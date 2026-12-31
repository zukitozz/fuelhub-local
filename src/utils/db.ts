import { boletaRequiereDni, MENSAJE_BOLETA_SIN_DNI } from './autoboleteo';
import { facturaSinRuc, MENSAJE_FACTURA_SIN_RUC } from './factura-receptor';
import { leerTiposPermitidos, mensajeTipoNoPermitido, SQL_TIPOS_PERMITIDOS, tipoPermitido } from './tipos-comprobante-cliente';
import { esPlacaOpcionalValida, MENSAJE_PLACA_INVALIDA, normalizarPlaca } from './placa';
import { esClientesVarios, RAZON_SOCIAL_CLIENTES_VARIOS } from './clientes-varios';
import { ICierreTurnoDetalle, ICierreTurnoSoles, IComprobanteAdmin, ICierreTurnoResponse, ICompraForm, IDbResponse, IEditarCierreTurno, IProduct, IProductoStoreResponse, ISerie } from '@/interfaces';
import sql, { ConnectionPool, ISqlTypeFactoryWithLength, ISqlTypeFactoryWithNoParams, Transaction } from 'mssql';
import { Constants } from './constants';
import { calculaSaldoCredito, sqlSaldoCredito } from './credito';
import { Session } from 'next-auth';
import { toLocaleStorage } from './formats';

    const config: sql.config = {
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        server: process.env.DB_SERVER||"", // e.g., 'localhost\\SQLEXPRESS' or 'your-azure-sql-server.database.windows.net'
        database: "",
        options: {
            encrypt: false, // Use for Azure SQL Database or if you have SSL/TLS configured
            trustServerCertificate: false // Change to false in production with a valid certificate
        }
    };

    interface PaginationParams {
        page: number; // Current page number
        limit: number; // Items per page
    }

    export function getOffset(params: PaginationParams): number {
        return (params.page - 1) * params.limit;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export async function executeQuery<T>(database: string, query: string, params?: { name: string, value: any, type: ISqlTypeFactoryWithLength|ISqlTypeFactoryWithNoParams }[]): Promise<T> {
        try {
            config.database = database;
            const pool = await sql.connect(config);
            const request = pool.request();

            if (params) {
                params.forEach(p => {
                    request.input(p.name, p.type, p.value);
                });
            }
            const result = await request.query(query);
            return result.recordset as unknown as T;
        } catch (err) {
            console.error("Error fetching executeQuery:");
            console.error(JSON.stringify(err));
            throw err;
        }
    }

    // Tipos de comprobante que se le pueden emitir a un cliente (Administracion > Clientes); null = todos.
    // Clientes varios (documento 0) nunca se limita: lo usan el autoboleteo y las ventas sin identificar.
    export async function tiposPermitidosDeCliente(numeroDocumento: string): Promise<string[] | null> {
        const documento = String(numeroDocumento ?? '').trim();
        if (!documento || esClientesVarios(documento)) return null;
        const filas = await executeQuery<{ tipos: string | null }[]>(process.env.DB_DATABASE_AUXILIAR || '', SQL_TIPOS_PERMITIDOS,
            [{ name: 'documento', type: sql.NVarChar, value: documento }]);
        return leerTiposPermitidos(filas?.[0]?.tipos);
    }

    // omitirStock: las correcciones de un comprobante (nota de credito + comprobante nuevo) no deben mover el
    // stock de tienda: la mercaderia se vendio una sola vez y ya se desconto con el comprobante original.
    // esCorreccion: el comprobante nuevo que reemplaza a otro corregido; es lo unico que un administrador puede emitir
    // ademas de notas de credito (un administrador modifica comprobantes, no genera ventas nuevas).
    // esReemision: la factura nueva que reemplaza a una que SUNAT no acepto (rechazada fuera de fecha o no enviada en plazo).
    // La emite el administrador, como esCorreccion, y no vuelve a validar el credito (lo consumio la original).
    // fechaEmisionFija: la fecha de emision viene fijada por el sistema (una nota de despacho que reemplaza a una factura conserva
    // la fecha de esa factura), asi que no exige que la serie permita fecha retroactiva. Nunca puede ser posterior a hoy.
    export async function saveBillingTransaction(comprobante: IComprobanteAdmin, opciones: { omitirStock?: boolean; esCorreccion?: boolean; esReemision?: boolean; fechaEmisionFija?: boolean } = {}): Promise<IComprobanteAdmin> {
        config.database = process.env.DB_DATABASE_AUXILIAR||"";
        //La placa se guarda sin guion ni espacios. En ventas nuevas se exige formato de placa peruana;
        //correcciones y reemisiones conservan la del original, pero no se asocia al cliente si es invalida.
        if (comprobante.placa) comprobante.placa = normalizarPlaca(comprobante.placa);
        if (comprobante.Receptor?.placa) comprobante.Receptor.placa = normalizarPlaca(comprobante.Receptor.placa);
        if (!esPlacaOpcionalValida(comprobante.Receptor?.placa)) {
            if (!opciones.esCorreccion && !opciones.esReemision) throw new Error(MENSAJE_PLACA_INVALIDA);
            comprobante.Receptor.placa = '';
        }
        try {
            const { 
                tipo_comprobante, fecha_emision, tipo_moneda, tipo_operacion, tipo_nota,
                tipo_documento_afectado, fecha_documento_afectado, numeracion_documento_afectado,
                motivo_documento_afectado, gravadas, igv, total, monto_letras, fecha_abastecimiento,
                id_abastecimiento, pistola, codigo_combustible, dec_combustible, volumen,
                inicio_medidor, fin_medidor, tiempo_abastecimiento, volumen_tanque,
                comentario, tarjeta, efectivo, yape, placa, billete, producto_precio, ruc, 
                enviado, estado_nota_despacho, comprobante_nota_despacho, fecha_facturado_nota_despacho,
                Receptor, UsuarioId, fecha_hora, impresion, IslaId
            } = comprobante;
            const pool: ConnectionPool = await sql.connect(config);
            const transaction: Transaction = new sql.Transaction(pool);
            await transaction.begin();

            try {
                    //El facturador rechaza las boletas de mas de 700 soles sin DNI. Se corta aqui,
                    //antes de consumir correlativo y de marcar el abastecimiento como facturado.
                    if (boletaRequiereDni(tipo_comprobante, Number(total), Receptor?.numero_documento)) {
                        throw new Error(MENSAJE_BOLETA_SIN_DNI);
                    }
                    //La factura exige RUC del receptor: sin esto se guardaba una factura a clientes varios que el
                    //facturador no envia y vence sin llegar a SUNAT. Antes de consumir correlativo.
                    if (facturaSinRuc(tipo_comprobante, Receptor?.numero_documento)) {
                        throw new Error(MENSAJE_FACTURA_SIN_RUC);
                    }
                    //Validar que el documento afectado no tenga ya una nota de credito vigente.
                    //Va dentro de la transaccion y antes de pedir correlativo para no consumir uno.
                    //Una NC con errors se considera no vigente: debe poder reemitirse.
                    if (tipo_comprobante === Constants.TIPO_COMPROBANTE.NOTA_CREDITO) {
                        //Sin documento afectado no se puede comprobar nada: se rechaza en vez
                        //de dejar pasar una NC que ademas quedaria huerfana
                        if (!numeracion_documento_afectado) {
                            throw new Error('La nota de crédito no indica a qué comprobante afecta');
                        }
                        const sqlNotaCreditoRequest = new sql.Request(transaction);
                        sqlNotaCreditoRequest.input('numeracion_documento_afectado', sql.NVarChar, numeracion_documento_afectado);
                        //Una NC que el facturador dejo ESPERANDO (la boleta aun no fue aceptada por SUNAT)
                        //tambien es vigente: se enviara sola, generar otra la duplicaria.
                        sqlNotaCreditoRequest.input('marcaEsperando', sql.NVarChar, `%${Constants.NC_ESPERANDO_MARCA}%`);
                        const notaPrevia = await sqlNotaCreditoRequest.query(`
                            SELECT TOP 1 numeracion_comprobante,
                                CASE WHEN errors LIKE @marcaEsperando THEN 1 ELSE 0 END AS esperando
                            FROM Comprobantes
                            WHERE tipo_comprobante = '07'
                            AND numeracion_documento_afectado = @numeracion_documento_afectado
                            AND (ISNULL(errors, '') = '' OR errors LIKE @marcaEsperando)
                        `);
                        const numeracionPrevia = notaPrevia.recordset[0]?.numeracion_comprobante;
                        if (numeracionPrevia) {
                            if (notaPrevia.recordset[0].esperando) {
                                throw new Error(`La nota de crédito ${numeracionPrevia} de ${numeracion_documento_afectado} está en espera: se enviará sola cuando SUNAT acepte la boleta. No hace falta generar otra.`);
                            }
                            throw new Error(`El comprobante ${numeracion_documento_afectado} ya tiene la nota de crédito ${numeracionPrevia}`);
                        }
                    }
                    //El codigo_proposito de Series depende de quien emite: el administrador tiene su
                    //propia serie (FACTURAS_BOLETAS_NC_ADMIN), distinta de la venta por dispensador.
                    //Se resuelve por el rol guardado en BD y no por lo que declare el cliente.
                    const sqlUsuarioRequest = new sql.Request(transaction);
                    sqlUsuarioRequest.input('UsuarioId', sql.Int, UsuarioId);
                    const usuarioEmisor = await sqlUsuarioRequest.query(`SELECT rol FROM Usuarios WHERE id = @UsuarioId`);
                    //Las notas de credito las emiten solo los administradores. Se valida aqui, con el rol
                    //guardado en BD, para que no se pueda saltar ocultando el boton en la pantalla.
                    if (tipo_comprobante === Constants.TIPO_COMPROBANTE.NOTA_CREDITO && usuarioEmisor.recordset[0]?.rol !== Constants.ROL.ADMIN_ROLE) {
                        throw new Error('Solo un administrador puede emitir notas de crédito');
                    }
                    //El administrador no vende (no tiene Market ni despachos): solo emite notas de credito, la factura que consolida notas
                    //de despacho y el comprobante nuevo de una correccion (que puede ser una nota de despacho)
                    const esAdminEmisor = usuarioEmisor.recordset[0]?.rol === Constants.ROL.ADMIN_ROLE;
                    const idsNotasAConsolidar = Array.isArray(comprobante.notas) ? comprobante.notas.map(Number).filter(n => Number.isInteger(n) && n > 0) : [];
                    const esConsolidacion = tipo_comprobante === Constants.TIPO_COMPROBANTE.FACTURA && idsNotasAConsolidar.length > 0;
                    if (esAdminEmisor && tipo_comprobante !== Constants.TIPO_COMPROBANTE.NOTA_CREDITO && !esConsolidacion && !opciones.esCorreccion && !opciones.esReemision) {
                        throw new Error('Un administrador no emite ventas: solo puede facturar notas de despacho pendientes y modificar comprobantes ya emitidos (Modificar). Las ventas las emiten los despachadores');
                    }
                    //La factura que consolida notas se valida en el servidor (no solo en la pantalla): todas deben ser notas de despacho
                    //pendientes de facturar y del mismo cliente que la factura. Va antes de pedir correlativo para no consumir uno.
                    if (esAdminEmisor && esConsolidacion) {
                        const sqlNotasRequest = new sql.Request(transaction);
                        const marcadores = idsNotasAConsolidar.map((_, i) => `@nota${i}`).join(', ');
                        idsNotasAConsolidar.forEach((idNota, i) => sqlNotasRequest.input(`nota${i}`, sql.Int, idNota));
                        sqlNotasRequest.input('documentoFactura', sql.NVarChar, Receptor?.numero_documento || '');
                        const notasValidas = await sqlNotasRequest.query(`
                            SELECT COUNT(*) AS validas
                            FROM Comprobantes n INNER JOIN Receptores r ON r.id = n.ReceptorId
                            WHERE n.id IN (${marcadores}) AND n.tipo_comprobante = '50' AND n.estado_nota_despacho IS NULL
                              AND r.numero_documento = @documentoFactura`);
                        if (Number(notasValidas.recordset[0]?.validas) !== new Set(idsNotasAConsolidar).size) {
                            throw new Error('Las notas de despacho elegidas ya fueron facturadas o no pertenecen al cliente de la factura. Actualiza la lista de notas.');
                        }
                    }
                    //Tipos de comprobante que el administrador le permite al cliente. No se aplica a:
                    // - la factura con la que el administrador consolida notas de despacho: es el cobro normal de un cliente que
                    //   solo recibe notas;
                    // - la correccion: se valida en actions/correcciones ANTES de anular el original (aqui ya seria tarde);
                    // - la reemision: repone una factura ya emitida que SUNAT no acepto, con el mismo cliente y tipo.
                    if (!(esAdminEmisor && esConsolidacion) && !opciones.esCorreccion && !opciones.esReemision && !esClientesVarios(Receptor?.numero_documento)) {
                        const sqlTiposRequest = new sql.Request(transaction);
                        sqlTiposRequest.input('documento', sql.NVarChar, String(Receptor?.numero_documento ?? '').trim());
                        const tipos = await sqlTiposRequest.query(SQL_TIPOS_PERMITIDOS);
                        const permitidos = leerTiposPermitidos(tipos.recordset?.[0]?.tipos);
                        if (permitidos && !tipoPermitido(permitidos, tipo_comprobante)) {
                            throw new Error(mensajeTipoNoPermitido(permitidos));
                        }
                    }
                    //La nota de despacho es un documento interno (no va a SUNAT) y comparte la serie de los despachadores aunque la emita un
                    //administrador: no hay serie de administrador para ella.
                    const codigoProposito = usuarioEmisor.recordset[0]?.rol === Constants.ROL.ADMIN_ROLE && tipo_comprobante !== Constants.TIPO_COMPROBANTE.NOTA_DESPACHO
                        ? Constants.CODIGO_PROPOSITO.ADMIN
                        : Constants.CODIGO_PROPOSITO.INTERNA;

                    //Obtiene prefijo
                    let prefijo: string = '';
                    if (tipo_comprobante === '07' && tipo_documento_afectado === '01') {
                        prefijo = 'FC';
                    } else if (tipo_comprobante === '07' && tipo_documento_afectado === '03') {    
                        prefijo = 'BC';
                    } else if (tipo_comprobante === '01') {
                        prefijo = 'F';
                    } else if (tipo_comprobante === '03') {
                        prefijo = 'B';
                    } else if (tipo_comprobante === '50') {
                        prefijo = 'N';                        
                    } else if (tipo_comprobante === '51') {
                        prefijo = 'C';
                    } else if (tipo_comprobante === '52') {
                        prefijo = 'I';                                                
                    }
                    //Obtener Serie
                    const sqlSerieRequest = new sql.Request(transaction);
                    sqlSerieRequest.input('tipo_comprobante', sql.NVarChar, tipo_comprobante);
                    sqlSerieRequest.input('tipo_facturacion', sql.NVarChar, codigoProposito);
                    const serie = await sqlSerieRequest.query(`SELECT serie, fecha_retroactiva from Series c where tipo_comprobante = @tipo_comprobante and codigo_proposito= @tipo_facturacion and estado = 1`);

                    const serieId = serie.recordset[0]?.serie;
                    const serieFechaRetroactiva = !!serie.recordset[0]?.fecha_retroactiva;

                    //La fecha de emision nunca puede ser futura, y solo puede ser distinta a hoy
                    //si la serie activa lo habilita explicitamente. Se valida contra la fecha del
                    //servidor, no la que declare el cliente, para que no se pueda burlar el flag.
                    const fechaHoy = toLocaleStorage(new Date()).slice(0, 10);
                    const fechaEmisionSolicitada = (fecha_emision || '').slice(0, 10);
                    if (fechaEmisionSolicitada !== fechaHoy) {
                        if (fechaEmisionSolicitada > fechaHoy) {
                            throw new Error('La fecha de emisión no puede ser posterior a hoy');
                        }
                        if (!serieFechaRetroactiva && !opciones.fechaEmisionFija) {
                            throw new Error('Esta serie no permite emitir comprobantes con fecha retroactiva');
                        }
                    }

                    const sqlCorrelativoRequest = new sql.Request(transaction);
                    sqlCorrelativoRequest.input('idTipoDocumento', sql.NVarChar, tipo_comprobante);//07
                    sqlCorrelativoRequest.input('idSerie', sql.NVarChar, serieId);//001
                    sqlCorrelativoRequest.input('prefijo', sql.NVarChar, prefijo);//BC
                    sqlCorrelativoRequest.input('ruc', sql.NVarChar, ruc);
                    sqlCorrelativoRequest.output('correlativo', sql.NVarChar);
                    sqlCorrelativoRequest.output('resultado', sql.Char);
                    const correlativo = await sqlCorrelativoRequest.execute(`dbo.spCorrelativoObtener`);
                    
                    if (correlativo.output['resultado'].trim() !== Constants.STATE_SQL_TRANSACTION.SUCCESS) {
                        throw new Error('Error al obtener correlativo: ' + correlativo.output['resultado'].trim());
                    }
                    const numeracion_comprobante = correlativo.output['correlativo'];
                    comprobante.numeracion_comprobante = numeracion_comprobante;
                    //Obtener receptor
                    //Clientes varios (documento 0) es un receptor compartido: no se le asigna placa, nombre ni
                    //direccion (se contaminaria para todas las ventas). La placa que se escriba en la venta queda
                    //solo en el comprobante: no se asocia al receptor ni a la tabla Placas, para que al buscar una
                    //placa no aparezca el cliente 0. Por eso no pasa por spReceptorCrear, que siempre las asocia.
                    const clientesVarios = esClientesVarios(Receptor.numero_documento);
                    let id_receptor: number;
                    if (clientesVarios) {
                        const sqlVariosRequest = new sql.Request(transaction);
                        sqlVariosRequest.input('razon', sql.NVarChar, RAZON_SOCIAL_CLIENTES_VARIOS);
                        const varios = await sqlVariosRequest.query(`
                            DECLARE @id int = (SELECT TOP 1 id FROM Receptores WHERE numero_documento = '0' ORDER BY id DESC);
                            IF @id IS NULL
                            BEGIN
                                INSERT INTO Receptores (numero_documento, tipo_documento, razon_social, direccion, correo, placa)
                                VALUES ('0', '0', @razon, '', '', '');
                                SET @id = SCOPE_IDENTITY();
                            END
                            SELECT @id AS id;`);
                        id_receptor = varios.recordset[0].id;
                    } else {
                        const sqlReceptorRequest = new sql.Request(transaction);
                        sqlReceptorRequest.input('numero', sql.NVarChar, Receptor.numero_documento);
                        sqlReceptorRequest.input('razon', sql.NVarChar, Receptor.razon_social);
                        sqlReceptorRequest.input('direccion', sql.NVarChar, Receptor.direccion);
                        sqlReceptorRequest.input('correo', sql.NVarChar, Receptor.correo);
                        sqlReceptorRequest.input('placa', sql.NVarChar, Receptor.placa);
                        sqlReceptorRequest.input('usuario', sql.Int, UsuarioId);
                        sqlReceptorRequest.output('resultado', sql.Int);
                        const receptor = await sqlReceptorRequest.execute(`dbo.spReceptorCrear`);
                        id_receptor = receptor.output['resultado'];
                    }
                    //La direccion escrita en la venta actualiza la del cliente: spReceptorCrear no la actualiza si el
                    //cliente ya existe. Impacta tambien a sus comprobantes anteriores (la impresion y el envio leen la
                    //direccion del cliente) y es lo esperado. Solo cuando viene con valor, para no borrar una existente.
                    const direccionVenta = (Receptor.direccion || '').trim().slice(0, 250);
                    if (!clientesVarios && direccionVenta) {
                        const sqlDireccionRequest = new sql.Request(transaction);
                        sqlDireccionRequest.input('id', sql.Int, id_receptor);
                        sqlDireccionRequest.input('direccion', sql.NVarChar, direccionVenta);
                        await sqlDireccionRequest.query(`UPDATE Receptores SET direccion = @direccion WHERE id = @id AND ISNULL(direccion, '') <> @direccion`);
                    }
                    //Si se factura a un cliente eliminado (inactivo), el sp lo reutiliza: se reactiva
                    const sqlReactivarRequest = new sql.Request(transaction);
                    sqlReactivarRequest.input('id', sql.Int, id_receptor);
                    await sqlReactivarRequest.query(`UPDATE Receptores set estado = 1 where id = @id and estado = 0`);
                    //spReceptorCrear deja los DNI con tipo '0', pero el facturador exige '1' (catalogo 06
                    //de SUNAT) y rechaza las boletas de mas de 700 soles. Los clientes varios (documento
                    //'0') y los RUC no se tocan.
                    if (/^\d{8}$/.test(Receptor.numero_documento || '')) {
                        const sqlTipoRequest = new sql.Request(transaction);
                        sqlTipoRequest.input('id', sql.Int, id_receptor);
                        sqlTipoRequest.input('tipo', sql.NVarChar, Constants.TIPO_DOCUMENTO.DNI_SUNAT);
                        await sqlTipoRequest.query(`UPDATE Receptores set tipo_documento = @tipo where id = @id and tipo_documento <> @tipo`);
                    }
                    //Venta al credito: solo facturas y boletas, a un cliente con credito y con saldo suficiente. Se valida dentro de
                    //la transaccion y bloqueando al cliente, para que dos ventas a la vez no se pasen del credito. La nota de credito
                    //hereda la marca del comprobante que afecta (restituye credito). En una correccion el comprobante nuevo hereda la
                    //marca del original y no se vuelve a validar el saldo (ya se consumio con el original).
                    let esCredito = 0;
                    if (tipo_comprobante === Constants.TIPO_COMPROBANTE.NOTA_CREDITO && numeracion_documento_afectado) {
                        const sqlAfectadoRequest = new sql.Request(transaction);
                        sqlAfectadoRequest.input('afectado', sql.NVarChar, numeracion_documento_afectado);
                        const afectado = await sqlAfectadoRequest.query(`SELECT TOP 1 ISNULL(es_credito, 0) AS es_credito FROM Comprobantes WHERE numeracion_comprobante = @afectado`);
                        esCredito = afectado.recordset[0]?.es_credito ? 1 : 0;
                    } else if (comprobante.es_credito && (tipo_comprobante === Constants.TIPO_COMPROBANTE.FACTURA || tipo_comprobante === Constants.TIPO_COMPROBANTE.BOLETA)) {
                        esCredito = 1;
                        //La reemision (factura que reemplaza a una rechazada por SUNAT) tampoco: el credito lo consumio la original
                        if (!opciones.esCorreccion && !opciones.esReemision) {
                            if (esClientesVarios(Receptor.numero_documento)) {
                                throw new Error('Una venta al crédito necesita un cliente identificado');
                            }
                            const sqlCreditoRequest = new sql.Request(transaction);
                            sqlCreditoRequest.input('receptorId', sql.Int, id_receptor);
                            const creditoResult = await sqlCreditoRequest.query(sqlSaldoCredito(true));
                            const credito = calculaSaldoCredito(creditoResult.recordset[0]?.limite, creditoResult.recordset[0]?.consumido, creditoResult.recordset[0]?.abonado);
                            if (!credito.habilitado) {
                                throw new Error('El cliente no tiene crédito habilitado');
                            }
                            if (Number(total) > credito.saldo + 0.001) {
                                throw new Error(`Crédito insuficiente: saldo S/ ${credito.saldo.toFixed(2)}, la venta es de S/ ${Number(total).toFixed(2)}`);
                            }
                        }
                    }
                    //Una venta al credito no se cobra en el turno: no suma a efectivo/tarjeta/yape del grifero
                    const cobraEnTurno = !(esCredito && tipo_comprobante !== Constants.TIPO_COMPROBANTE.NOTA_CREDITO);
                    //Insertar comprobante
                    const sqlRequest = new sql.Request(transaction);
                    sqlRequest.input('tipo_comprobante', sql.NVarChar, tipo_comprobante);
                    sqlRequest.input('numeracion_comprobante', sql.NVarChar, numeracion_comprobante);
                    sqlRequest.input('fecha_emision', sql.NVarChar, fecha_emision);
                    sqlRequest.input('tipo_moneda', sql.NVarChar, tipo_moneda);
                    sqlRequest.input('tipo_operacion', sql.NVarChar, tipo_operacion);
                    sqlRequest.input('tipo_nota', sql.NVarChar, tipo_nota);
                    sqlRequest.input('tipo_documento_afectado', sql.NVarChar, tipo_documento_afectado);
                    sqlRequest.input('fecha_documento_afectado', sql.NVarChar, fecha_documento_afectado);
                    sqlRequest.input('numeracion_documento_afectado', sql.NVarChar, numeracion_documento_afectado);
                    sqlRequest.input('motivo_documento_afectado', sql.NVarChar, motivo_documento_afectado);
                    sqlRequest.input('gravadas', sql.Float, gravadas);
                    sqlRequest.input('igv', sql.Float, igv);
                    sqlRequest.input('total', sql.Float, total);
                    sqlRequest.input('monto_letras', sql.NVarChar, monto_letras);
                    sqlRequest.input('id_abastecimiento', sql.Int, id_abastecimiento);
                    sqlRequest.input('pistola', sql.Float, pistola);
                    sqlRequest.input('codigo_combustible', sql.NVarChar, codigo_combustible);
                    sqlRequest.input('dec_combustible', sql.NVarChar, dec_combustible);
                    sqlRequest.input('volumen', sql.Float, volumen);
                    sqlRequest.input('fecha_abastecimiento', sql.NVarChar,fecha_abastecimiento);
                    sqlRequest.input('inicio_medidor', sql.Float, inicio_medidor);
                    sqlRequest.input('fin_medidor', sql.Float, fin_medidor);
                    sqlRequest.input('tiempo_abastecimiento', sql.Int, tiempo_abastecimiento);
                    sqlRequest.input('volumen_tanque', sql.Float, volumen_tanque);
                    sqlRequest.input('comentario', sql.NVarChar, comentario);
                    sqlRequest.input('pago_tarjeta', sql.Float, cobraEnTurno ? tarjeta : 0);
                    sqlRequest.input('pago_efectivo', sql.Float, cobraEnTurno ? efectivo : 0);
                    sqlRequest.input('pago_yape', sql.Float, cobraEnTurno ? yape : 0);
                    sqlRequest.input('es_credito', sql.Bit, esCredito ? 1 : 0);
                    sqlRequest.input('placa', sql.NVarChar, placa);
                    sqlRequest.input('billete', sql.Float, billete);
                    sqlRequest.input('producto_precio', sql.Float, producto_precio);
                    sqlRequest.input('ruc', sql.NVarChar, ruc);
                    sqlRequest.input('enviado', sql.Bit, enviado);
                    //La columna es bit: enlazarla como NVarChar rompe si el valor no es null
                    sqlRequest.input('estado_nota_despacho', sql.Bit, estado_nota_despacho);
                    sqlRequest.input('comprobante_nota_despacho', sql.NVarChar, comprobante_nota_despacho);
                    sqlRequest.input('fecha_facturado_nota_despacho', sql.NVarChar, fecha_facturado_nota_despacho);
                    sqlRequest.input('ReceptorId', sql.Int, id_receptor);
                    sqlRequest.input('UsuarioId', sql.Int, UsuarioId);
                    sqlRequest.input('CierreTurnoId', sql.Int, null);
                    sqlRequest.input('fecha_hora', sql.NVarChar, fecha_hora);
                    sqlRequest.input('impresion', sql.Int, Receptor.numero_documento === '0'?1:impresion);
                    sqlRequest.input('IslaId', sql.Int, IslaId);

                    const query_insert = `INSERT INTO Comprobantes (
                            tipo_comprobante, numeracion_comprobante, fecha_emision, tipo_moneda, tipo_operacion, tipo_nota,
                            tipo_documento_afectado, fecha_documento_afectado, numeracion_documento_afectado,
                            motivo_documento_afectado, total_gravadas, total_igv, total_venta, monto_letras,
                            id_abastecimiento, pistola, codigo_combustible, dec_combustible, volumen,
                            fecha_abastecimiento, inicio_medidor, fin_medidor, tiempo_abastecimiento,
                            volumen_tanque, comentario, pago_tarjeta, pago_efectivo, pago_yape, 
                            placa, billete, producto_precio, ruc, enviado, 
                            estado_nota_despacho, comprobante_nota_despacho, fecha_facturado_nota_despacho, 
                            ReceptorId, UsuarioId, CierreTurnoId, fecha_hora, 
                            gravadas, igv, total, impresion, IslaId, es_credito
                        ) VALUES (@tipo_comprobante, @numeracion_comprobante, @fecha_emision, @tipo_moneda, @tipo_operacion, @tipo_nota,
                            @tipo_documento_afectado, @fecha_documento_afectado, @numeracion_documento_afectado,
                            @motivo_documento_afectado, @gravadas, @igv, @total, @monto_letras,
                            @id_abastecimiento, @pistola, @codigo_combustible, @dec_combustible, @volumen,
                            @fecha_abastecimiento, @inicio_medidor, @fin_medidor, @tiempo_abastecimiento,
                            @volumen_tanque, @comentario, @pago_tarjeta, @pago_efectivo, @pago_yape,
                            @placa, @billete, @producto_precio, @ruc, @enviado, 
                            @estado_nota_despacho, @comprobante_nota_despacho, @fecha_facturado_nota_despacho,
                            @ReceptorId, @UsuarioId, @CierreTurnoId, @fecha_hora, 
                            @gravadas, @igv, @total, @impresion, @IslaId, @es_credito
                        ); SELECT SCOPE_IDENTITY() AS id;`
                    const result = await sqlRequest.query(query_insert);
                    const comprobanteId = result.recordset[0]?.id;
                    //Codigos de los combustibles despachados por pistola: su stock es el tanque,
                    //no se gestiona por Compras ni se descuenta aqui.
                    const sqlPistolasRequest = new sql.Request(transaction);
                    const codigosPistola = await sqlPistolasRequest.query(`SELECT DISTINCT TRY_CAST(codigo_producto AS INT) as codigo FROM Pistolas`);
                    const codigosPistolaSet = new Set(codigosPistola.recordset.map(r => String(r.codigo)));
                    //Insertar items
                    for (const item of comprobante.items) {
                        const itemRequest = new sql.Request(transaction);
                        itemRequest.input('ComprobanteId', sql.Int, comprobanteId);
                        itemRequest.input('cantidad', sql.VarChar, item.cantidad);
                        itemRequest.input('valor_unitario', sql.NVarChar, item.valor_unitario);
                        itemRequest.input('precio_unitario',  sql.NVarChar, item.precio_unitario);
                        itemRequest.input('igv',  sql.NVarChar, item.igv);
                        itemRequest.input('descripcion', sql.NVarChar, item.descripcion);
                        itemRequest.input('codigo_producto', sql.NVarChar, item.codigo_producto);
                        itemRequest.input('medida', sql.NVarChar, item.medida);
                        itemRequest.input('valor_venta', sql.Float, item.valor_venta);
                        itemRequest.input('precio_venta', sql.Decimal(18,2), item.precio_venta);
                        itemRequest.input('valor', sql.Float, item.valor);
                        itemRequest.input('precio', sql.Float, item.precio);
                        itemRequest.input('igv_venta', sql.Float, item.igv_venta);
                        itemRequest.input('codigo', sql.Int, item.codigo);
                        itemRequest.input('cantidad_venta', sql.Float, item.cantidad_venta);
                        itemRequest.input('placa', sql.NVarChar, item.placa ? String(item.placa).trim().slice(0, 20) : null);
                        await itemRequest.query(`INSERT INTO Items (
                                ComprobanteId, cantidad, valor_unitario, precio_unitario, igv, descripcion,
                                codigo_producto, medida, valor_venta, precio_venta, valor, precio, igv_venta, codigo, cantidad_venta, placa,
                                codigo_sunat
                            ) VALUES (@ComprobanteId, @cantidad, @valor_unitario, @precio_unitario, @igv, @descripcion,
                                @codigo_producto, @medida, @valor_venta, @precio_venta, @valor, @precio, @igv_venta, @codigo, @cantidad_venta, @placa,
                                --Copia del codigo de producto SUNAT vigente al emitir: el facturador lo envia por item
                                (SELECT TOP 1 p.codigo_sunat FROM Productos p WHERE p.codigo = @codigo_producto)
                            );`);
                        //Descontar stock de productos de tienda (no gestiona el stock de los
                        //combustibles despachados por pistola, su inventario real es el tanque)
                        //La factura que consolida notas de despacho tampoco descuenta: cada nota ya descontó su stock al emitirse
                        if (!opciones.omitirStock && !(comprobante.notas && comprobante.notas.length > 0) && !codigosPistolaSet.has(String(Number(item.codigo_producto)))) {
                            const stockRequest = new sql.Request(transaction);
                            stockRequest.input('codigo_producto', sql.NVarChar, item.codigo_producto);
                            stockRequest.input('cantidad_venta', sql.Float, item.cantidad_venta);
                            await stockRequest.query(`UPDATE Productos SET stock = stock - @cantidad_venta WHERE codigo = @codigo_producto`);
                        }
                    }
                    //Actualizar notas relacionadas
                    if(comprobante.notas && comprobante.notas.length > 0){

                        for (const notaId of comprobante.notas) {
                            const sqlRequestNotas = new sql.Request(transaction);
                            sqlRequestNotas.input('comprobante_nota_despacho', sql.NVarChar, numeracion_comprobante);
                            sqlRequestNotas.input('fecha_facturado_nota_despacho', sql.NVarChar, fecha_emision);
                            sqlRequestNotas.input('id_comprobante', sql.Int, notaId);
                            await sqlRequestNotas.query(`UPDATE Comprobantes SET estado_nota_despacho = 1, comprobante_nota_despacho = @comprobante_nota_despacho, fecha_facturado_nota_despacho = @fecha_facturado_nota_despacho WHERE id = @id_comprobante`);
                        }
                    }
                    //Actualizar abastecimientos
                    const sqlRequestAbatecimientos = new sql.Request(transaction);
                    sqlRequestAbatecimientos.input('idAbastecimiento', sql.Int, id_abastecimiento);
                    await sqlRequestAbatecimientos.query(`Update DEMOSQL.dbo.Abastecimientos set estado = 1 where idAbastecimiento = @idAbastecimiento`);
                await transaction.commit();
                comprobante.id = Number(comprobanteId);
                return comprobante;
            } catch (err) {
                console.error("Error executing transaction:");
                console.error(JSON.stringify(err));
                await transaction.rollback();
                throw err;
            }
        } catch (error) {
            console.error("Error executing transaction:");
            console.error(JSON.stringify(error));
            throw error;
        }
    }
    type ComprobantePdf = {
        numeracion_comprobante: string;
        tipo_comprobante?: string;
        pdf_bytes: Buffer|null;
    }
    export async function getComprobantePdfBytes(id: number): Promise<ComprobantePdf> {
        config.database = process.env.DB_DATABASE_AUXILIAR || "";
        const pool = await sql.connect(config);
        const request = pool.request();
        request.input('id', sql.Int, id);
        const result = await request.query(`SELECT numeracion_comprobante, tipo_comprobante, pdf_bytes FROM Comprobantes WHERE id = @id`);
        const bytes = result.recordset[0]?.pdf_bytes;
        const numeracion = result.recordset[0]?.numeracion_comprobante;
        return { numeracion_comprobante: numeracion, tipo_comprobante: result.recordset[0]?.tipo_comprobante, pdf_bytes: bytes ? Buffer.from(bytes) : null };
    }

    //Guarda el PDF solo mientras esta pendiente de subir a S3 (pdf_enviado = 0) y no tiene uno: pdf_bytes es un
    //buzon temporal que vacia el facturador al subirlo. Devuelve true si lo guardo.
    export async function saveComprobantePdfBytes(id: number, pdfBytes: Buffer): Promise<boolean> {
        config.database = process.env.DB_DATABASE_AUXILIAR || "";
        const pool = await sql.connect(config);
        const request = pool.request();
        request.input('id', sql.Int, id);
        request.input('pdf_bytes', sql.VarBinary(sql.MAX), pdfBytes);
        const result = await request.query(`UPDATE Comprobantes SET pdf_bytes = @pdf_bytes WHERE id = @id AND ISNULL(pdf_enviado, 0) = 0 AND pdf_bytes IS NULL`);
        return (result.rowsAffected[0] ?? 0) > 0;
    }

    export async function saveCierreTurnoTransaction(session: Session|null, total: number, soles: ICierreTurnoSoles, productos: ICierreTurnoDetalle[]): Promise<ICierreTurnoResponse>{
        config.database = process.env.DB_DATABASE_AUXILIAR||"";
        const pool: ConnectionPool = await sql.connect(config);
        try {
            
            const transaction: Transaction = new sql.Transaction(pool);
            try {
                const usuarioId = +(session?.user.id || 0);
                const turno = session?.user.jornada || "";
                const isla = session?.user.isla || "";
                const fecha_inicio = session?.user.fecha_registro || "";
                await transaction.begin();

                //Los totales llegan del navegador, calculados al abrir la pantalla. Si entraron
                //ventas despues, quedarian fuera del cierre aunque el barrido de mas abajo si las
                //marca. Se recalcula aqui con el MISMO criterio que usa ese barrido
                //(CierreturnoId IS NULL) para que ambos correspondan al mismo instante.
                const reqProductos = new sql.Request(transaction);
                const productosActuales = (await reqProductos.query(`
                    select i.descripcion as producto, i.medida as medida, i.codigo_producto as codigo,
                    sum(CASE when tipo_comprobante in ('01','03','52') and ISNULL(c.es_credito,0) = 0 then i.cantidad_venta else 0 END) as total_cantidad,
                    sum(CASE when tipo_comprobante = '50' then i.cantidad_venta else 0 END) as despacho_cantidad,
                    sum(CASE when tipo_comprobante = '51' then i.cantidad_venta else 0 END) as calibracion_cantidad,
                    sum(CASE when tipo_comprobante in ('01','03','52') and ISNULL(c.es_credito,0) = 0 then i.precio_venta else 0 END) as total_soles,
                    sum(CASE when tipo_comprobante = '50' then i.precio_venta else 0 END) as despacho_soles,
                    sum(CASE when tipo_comprobante = '51' then i.precio_venta else 0 END) as calibracion_soles,
                    sum(CASE when tipo_comprobante in ('01','03') and c.es_credito = 1 then i.cantidad_venta else 0 END) as credito_cantidad,
                    sum(CASE when tipo_comprobante in ('01','03') and c.es_credito = 1 then i.precio_venta else 0 END) as credito_soles
                    from Comprobantes c
                    inner join Items i on c.id = i.ComprobanteId
                    where CierreturnoId is null and UsuarioId = ${usuarioId}
                    group by i.descripcion, i.medida, i.codigo_producto;
                `)).recordset as ICierreTurnoDetalle[];

                const reqSoles = new sql.Request(transaction);
                const solesActuales = (await reqSoles.query(`
                    select ISNULL(sum(pago_efectivo),0) as efectivo,
                           ISNULL(sum(pago_tarjeta),0) as tarjeta,
                           ISNULL(sum(pago_yape),0) as yape
                    from Comprobantes
                    where CierreturnoId is null and tipo_comprobante in ('01','03','52') and ISNULL(es_credito,0) = 0 and UsuarioId = ${usuarioId};
                `)).recordset[0] as ICierreTurnoSoles;

                const totalActual = solesActuales.efectivo + solesActuales.tarjeta + solesActuales.yape;

                //No se guarda en silencio una cifra distinta a la que vio el despachador: el
                //voucher saldria con un monto que nunca tuvo en pantalla.
                if (Math.abs(totalActual - total) > 0.01) {
                    throw new Error(
                        `Ingresaron ventas nuevas mientras la pantalla estaba abierta. ` +
                        `La pantalla muestra S/ ${total.toFixed(2)} y el sistema tiene S/ ${totalActual.toFixed(2)}. ` +
                        `Actualiza la pantalla y vuelve a cerrar el turno.`
                    );
                }

                //Insertar cierre
                const sqlRequest = new sql.Request(transaction);
                sqlRequest.input('total', sql.Float, totalActual);
                sqlRequest.input('fecha', sql.NVarChar, toLocaleStorage(new Date()));
                sqlRequest.input('fecha_inicio', sql.NVarChar, fecha_inicio);
                sqlRequest.input('turno', sql.NVarChar, turno);
                sqlRequest.input('isla', sql.NVarChar, isla);
                sqlRequest.input('efectivo', sql.Float, solesActuales.efectivo);
                sqlRequest.input('tarjeta', sql.Float, solesActuales.tarjeta);
                sqlRequest.input('yape', sql.Float, solesActuales.yape);
                sqlRequest.input('UsuarioId', sql.Int, usuarioId);
                
                

                const result = await sqlRequest.query(`INSERT INTO Cierreturnos (
                    total, fecha, fecha_inicio, turno, isla, efectivo, tarjeta, yape, UsuarioId
                ) VALUES ( 
                    @total, @fecha, @fecha_inicio, @turno, @isla, @efectivo, @tarjeta, @yape, @UsuarioId
                ); SELECT SCOPE_IDENTITY() AS id;`);
                
                const cierreturnoId = result.recordset[0]?.id;

                //Insertar detalle cierre
                const products_insert = productosActuales.map(n => `(${cierreturnoId},${Object.values(n).map(v => `'${v}'`).join(", ")})`).join(', ')

                

                const sqlRequestCierreDetalle = new sql.Request(transaction);
                const query_detalle = `INSERT INTO Cierreturnosdetalle (
                    CierreturnoId,producto,medida,codigo,total_cantidad,despacho_cantidad,calibracion_cantidad,total_soles,despacho_soles, calibracion_soles, credito_cantidad, credito_soles  
                ) VALUES ${products_insert}`

                await sqlRequestCierreDetalle.query(query_detalle);

                //Actualizar abastecimientos
                const sqlRequestComprobantes = new sql.Request(transaction);
                sqlRequestComprobantes.input('CierreturnoId', sql.Int, cierreturnoId);
                sqlRequestComprobantes.input('UsuarioId', sql.Int, usuarioId);
                await sqlRequestComprobantes.query(`Update Comprobantes set CierreturnoId = @CierreturnoId where UsuarioId = @UsuarioId and CierreturnoId is null`);

                //Actualizar gastos
                const sqlRequestGastos = new sql.Request(transaction);
                sqlRequestGastos.input('CierreturnoId', sql.Int, cierreturnoId);
                sqlRequestGastos.input('UsuarioId', sql.Int, usuarioId);
                await sqlRequestGastos.query(`Update Gastos set CierreturnoId = @CierreturnoId where UsuarioId = @UsuarioId and CierreturnoId is null`);

                //Actualizar gastos
                const sqlRequestDepositos = new sql.Request(transaction);
                sqlRequestDepositos.input('CierreturnoId', sql.Int, cierreturnoId);
                sqlRequestDepositos.input('UsuarioId', sql.Int, usuarioId);
                await sqlRequestDepositos.query(`Update Depositos set CierreturnoId = @CierreturnoId where UsuarioId = @UsuarioId and CierreturnoId is null`);


                // Cierra TODAS las sesiones abiertas del usuario, sin filtrar por jornada:
                // las de otras jornadas nunca serían cerradas por ningún cierre y se acumulan
                const sqlRequestLogins = new sql.Request(transaction);
                sqlRequestLogins.input('UsuarioId', sql.Int, usuarioId);
                sqlRequestLogins.input('fecha_fin', sql.NVarChar, toLocaleStorage(new Date()));
                await sqlRequestLogins.query(`Update Logins set fecha_fin = @fecha_fin where UsuarioId = @UsuarioId and fecha_fin is null`);

                await transaction.commit();

                return {
                    message: "Cierre realizado correctamente",
                    status: true,                    
                }
            }catch(error){
                console.error("Error executing transaction: saveCierreTurnoTransaction");
                console.error(JSON.stringify(error));
                await transaction.rollback();
                return {
                    message: `Error al cerrar turno | ${JSON.stringify(error)}`,
                    status: false,                    
                }
            }            
        } catch (error) {
            console.error("Pool connection error:", error);
            return {
                message: `Error al cerrar turno | ${JSON.stringify(error)}`,
                status: false,                    
            }            
        } finally {
            if (pool) await pool.close();
        }
    }

    export async function updateCierreTurnoTransaction(session: Session|null, payload: IEditarCierreTurno): Promise<ICierreTurnoResponse>{
        config.database = process.env.DB_DATABASE_AUXILIAR||"";
        const pool: ConnectionPool = await sql.connect(config);
        try {
            const transaction: Transaction = new sql.Transaction(pool);
            try {
                const usuarioSesionId = +(session?.user.id || 0);
                await transaction.begin();

                //No se confia en el rol que declara el cliente: se relee el rol real del
                //usuario de sesion desde la base, igual que saveBillingTransaction. Editar un
                //cierre es exclusivo de administradores, y ocurre justamente despues del cierre
                //de dia (la pantalla que llama a esto solo lista cierres ya consolidados), por
                //eso no se bloquea por CierrediaId.
                const reqCierre = new sql.Request(transaction);
                reqCierre.input('id', sql.Int, payload.id);
                const cierre = (await reqCierre.query(`
                    SELECT UsuarioId, CierrediaId FROM Cierreturnos WHERE id = @id
                `)).recordset[0] as { UsuarioId: number; CierrediaId: number|null } | undefined;

                if (!cierre) {
                    throw new Error(`El cierre de turno indicado no existe`);
                }

                const reqUsuario = new sql.Request(transaction);
                reqUsuario.input('usuarioSesionId', sql.Int, usuarioSesionId);
                const usuarioSesion = (await reqUsuario.query(`
                    SELECT rol FROM Usuarios WHERE id = @usuarioSesionId
                `)).recordset[0] as { rol: string } | undefined;

                const esAdmin = usuarioSesion?.rol === Constants.ROL.ADMIN_ROLE;

                if (!esAdmin) {
                    throw new Error(`Solo un administrador puede editar un cierre de turno`);
                }

                const sqlRequest = new sql.Request(transaction);
                sqlRequest.input('id', sql.Int, payload.id);
                sqlRequest.input('observaciones', sql.NVarChar, payload.observaciones || null);
                sqlRequest.input('billetes_contado', sql.Float, payload.billetes_contado);
                sqlRequest.input('monedas_contado', sql.Float, payload.monedas_contado);
                sqlRequest.input('tarjeta_contado', sql.Float, payload.tarjeta_contado);
                sqlRequest.input('transferencia_contado', sql.Float, payload.transferencia_contado);
                sqlRequest.input('yape_contado', sql.Float, payload.yape_contado);
                sqlRequest.input('falsos_contado', sql.Float, payload.falsos_contado);
                sqlRequest.input('actualizado_por', sql.Int, usuarioSesionId);
                sqlRequest.input('fecha_actualizacion', sql.NVarChar, toLocaleStorage(new Date()));
                await sqlRequest.query(`
                    UPDATE Cierreturnos SET
                        observaciones = @observaciones,
                        billetes_contado = @billetes_contado,
                        monedas_contado = @monedas_contado,
                        tarjeta_contado = @tarjeta_contado,
                        transferencia_contado = @transferencia_contado,
                        yape_contado = @yape_contado,
                        falsos_contado = @falsos_contado,
                        actualizado_por = @actualizado_por,
                        fecha_actualizacion = @fecha_actualizacion
                    WHERE id = @id
                `);

                //Un id positivo es un gasto/deposito ya existente (UPDATE); un id <= 0 es una
                //fila agregada en el modal para un gasto/deposito que nunca se registro en su
                //momento y se inserta directo ya enganchado a este cierre.
                for (const gasto of payload.gastos) {
                    const reqGasto = new sql.Request(transaction);
                    reqGasto.input('cierreturnoId', sql.Int, payload.id);
                    reqGasto.input('concepto', sql.NVarChar, gasto.concepto);
                    reqGasto.input('monto', sql.Float, gasto.monto);
                    reqGasto.input('autorizado', sql.NVarChar, gasto.autorizado || '');
                    if (gasto.id > 0) {
                        reqGasto.input('id', sql.Int, gasto.id);
                        await reqGasto.query(`
                            UPDATE Gastos SET concepto = @concepto, monto = @monto, autorizado = @autorizado
                            WHERE id = @id AND CierreturnoId = @cierreturnoId
                        `);
                    } else {
                        reqGasto.input('usuario_gasto', sql.NVarChar, gasto.usuario_gasto || '');
                        reqGasto.input('turno', sql.NVarChar, gasto.turno || '');
                        reqGasto.input('fecha', sql.NVarChar, gasto.fecha || toLocaleStorage(new Date()));
                        reqGasto.input('UsuarioId', sql.Int, gasto.UsuarioId);
                        await reqGasto.query(`
                            INSERT INTO Gastos (concepto, monto, usuario_gasto, autorizado, turno, fecha, UsuarioId, CierreturnoId)
                            VALUES (@concepto, @monto, @usuario_gasto, @autorizado, @turno, @fecha, @UsuarioId, @cierreturnoId)
                        `);
                    }
                }

                for (const deposito of payload.depositos) {
                    const reqDeposito = new sql.Request(transaction);
                    reqDeposito.input('cierreturnoId', sql.Int, payload.id);
                    reqDeposito.input('concepto', sql.NVarChar, deposito.concepto);
                    reqDeposito.input('monto', sql.Float, deposito.monto);
                    if (deposito.id > 0) {
                        reqDeposito.input('id', sql.Int, deposito.id);
                        await reqDeposito.query(`
                            UPDATE Depositos SET concepto = @concepto, monto = @monto
                            WHERE id = @id AND CierreturnoId = @cierreturnoId
                        `);
                    } else {
                        reqDeposito.input('usuario', sql.NVarChar, deposito.usuario || '');
                        reqDeposito.input('turno', sql.NVarChar, deposito.turno || '');
                        reqDeposito.input('fecha', sql.NVarChar, deposito.fecha || toLocaleStorage(new Date()));
                        reqDeposito.input('UsuarioId', sql.Int, deposito.UsuarioId);
                        await reqDeposito.query(`
                            INSERT INTO Depositos (concepto, monto, usuario, turno, fecha, UsuarioId, CierreturnoId)
                            VALUES (@concepto, @monto, @usuario, @turno, @fecha, @UsuarioId, @cierreturnoId)
                        `);
                    }
                }

                await transaction.commit();

                return {
                    message: "Cierre de turno actualizado correctamente",
                    status: true,
                }
            }catch(error){
                console.error("Error executing transaction: updateCierreTurnoTransaction");
                console.error(error);
                await transaction.rollback();
                return {
                    message: `Error al actualizar cierre | ${error instanceof Error ? error.message : JSON.stringify(error)}`,
                    status: false,
                }
            }
        } catch (error) {
            console.error("Pool connection error:", error);
            return {
                message: `Error al actualizar cierre | ${error instanceof Error ? error.message : JSON.stringify(error)}`,
                status: false,
            }
        } finally {
            if (pool) await pool.close();
        }
    }

    export async function saveCierreDiaTransaction(session: Session|null, total: number): Promise<ICierreTurnoResponse>{
        config.database = process.env.DB_DATABASE_AUXILIAR||"";
        try {
            const pool: ConnectionPool = await sql.connect(config);
            const transaction: Transaction = new sql.Transaction(pool);
            const isla = session?.user.isla || "";

            await transaction.begin();
            try {
                //El total llega del navegador, calculado al abrir la pantalla. Si un despachador
                //cierra turno despues, ese turno igual entra por el barrido de mas abajo
                //(CierrediaId IS NULL) y la cabecera queda por debajo de su propio detalle.
                //Se recalcula aqui con el MISMO criterio del barrido para contrastarlo con lo
                //que el administrador tiene a la vista.
                const reqPendiente = new sql.Request(transaction);
                const pendiente = Number((await reqPendiente.query(`
                    select ISNULL(sum(total), 0) as total from Cierreturnos where CierrediaId is null
                `)).recordset[0]?.total || 0);

                //No se cierra en silencio con una cifra que el administrador nunca vio: contra el
                //voucher impreso se cuadra el efectivo del dia.
                //Se compara en centavos enteros: en punto flotante una diferencia de
                //exactamente un centavo da 0.010000000000218 y disparaba el bloqueo de mas.
                if (Math.abs(Math.round(pendiente * 100) - Math.round(Number(total || 0) * 100)) > 1) {
                    throw new Error(`El total cambio mientras estabas en la pantalla: mostraba ${Number(total || 0).toFixed(2)} y ahora hay ${pendiente.toFixed(2)}. Actualiza la pantalla y vuelve a cerrar el dia.`);
                }

                //La cabecera entra en 0 y se completa despues del barrido: asi el total se deriva
                //de los turnos que realmente quedaron enganchados y no puede descuadrar contra su
                //detalle ni aunque entre un turno entre la validacion y el barrido.
                const sqlRequest = new sql.Request(transaction);
                sqlRequest.input('isla', sql.NVarChar, isla);

                const result = await sqlRequest.query(`INSERT INTO Cierredias (
                    total, fecha, isla, estado
                ) VALUES ( 
                    0, GETDATE(), @isla, 1
                ); SELECT SCOPE_IDENTITY() AS id;`);

                const cierrediaId = result.recordset[0]?.id;

                //Actualizar cierre turnos
                const sqlRequestComprobantes = new sql.Request(transaction);
                sqlRequestComprobantes.input('CierrediaId', sql.Int, cierrediaId);
                await sqlRequestComprobantes.query(`Update Cierreturnos set CierrediaId = @CierrediaId where CierrediaId is null`);

                const sqlRequestTotal = new sql.Request(transaction);
                sqlRequestTotal.input('CierrediaId', sql.Int, cierrediaId);
                await sqlRequestTotal.query(`Update Cierredias set total = (select ISNULL(sum(total), 0) from Cierreturnos where CierrediaId = @CierrediaId) where id = @CierrediaId`);

                await transaction.commit();
                return {
                    message: "Cierre de dia realizado correctamente",
                    status: true,                    
                }            
            }catch(error){
                console.error("Error executing transaction: saveCierreDiaTransaction");
                console.error(error);
                //Sin el rollback la transaccion queda abierta reteniendo bloqueos sobre Cierreturnos
                await transaction.rollback();
                return {
                    message: `Error al cerrar dia | ${error instanceof Error ? error.message : JSON.stringify(error)}`,
                    status: false,                    
                }
            }
        }catch(error){
            console.error("Pool connection error:", error);
            return {
                message: `Error al cerrar dia | ${error instanceof Error ? error.message : JSON.stringify(error)}`,
                status: false,                    
            }
        }
    }    

    export async function saveProductoTransaction({ id, medida, nombre, descripcion, precio, img, tipo, codigosBarras, codigo_sunat }: IProduct): Promise<IProductoStoreResponse> {
    let message = `Ocurrió un error al registrar producto`;
    config.database = process.env.DB_DATABASE_AUXILIAR || "";
    let result: sql.IResult<any>;
    let productoId: number | null = null;
    let query = '';
    
    const pool: ConnectionPool = await sql.connect(config);
    const transaction: Transaction = new sql.Transaction(pool);        
    
    try {
        await transaction.begin();
        const sqlRequest = new sql.Request(transaction);
        sqlRequest.input('medida', sql.NVarChar, medida);
        sqlRequest.input('nombre', sql.NVarChar, nombre);
        sqlRequest.input('descripcion', sql.NVarChar, descripcion);
        sqlRequest.input('precio', sql.Float, precio);
        // El valor (precio sin IGV) siempre se deriva del precio para que no queden desfasados
        const taxRate = Number.parseFloat(process.env.NEXT_PUBLIC_TAX || "0.18");
        sqlRequest.input('valor', sql.Float, Math.round((precio / (1 + taxRate)) * 10000000000) / 10000000000);
        // Si el img viene undefined o null, asegúrate de enviar null a la DB
        sqlRequest.input('img', sql.NVarChar, img || null); 
        sqlRequest.input('tipo', sql.NVarChar, tipo);
        // Codigo de producto SUNAT (UNSPSC): 8 digitos o vacio (se guarda NULL)
        const codigoSunat = (codigo_sunat || '').trim();
        if (codigoSunat && !/^\d{8}$/.test(codigoSunat)) {
            throw new Error('El código de producto SUNAT debe tener 8 dígitos');
        }
        sqlRequest.input('codigo_sunat', sql.NVarChar, codigoSunat || null);

        if (id && id !== 0) { // Validamos que exista un ID real de actualización
            sqlRequest.input('id', sql.Int, id); // Cambiado a sql.Int (los IDs suelen ser enteros, no Float)
            productoId = id;
            query = `UPDATE Productos set nombre = @nombre, descripcion = @descripcion, medida = @medida, precio = @precio, valor = @valor, img = @img, tipo = @tipo, codigo_sunat = @codigo_sunat where id = @id`;
            await sqlRequest.query(query);
        } else {
            // SOLUCIÓN: Agregamos OUTPUT INSERTED.id para poder leer el ID generado
            query = `INSERT into Productos (nombre, descripcion, medida, precio, valor, img, tipo, codigo_sunat) 
                     OUTPUT INSERTED.id 
                     values (@nombre, @descripcion, @medida, @precio, @valor, @img, @tipo, @codigo_sunat)`;
            
            result = await sqlRequest.query(query);
            // Ahora sí el recordset tendrá la propiedad id disponible
            productoId = result.recordset[0]?.id;
        }

        if (!productoId) {
            throw new Error("No se pudo obtener o asignar el ID del producto.");
        }
 
        for (const codigo of codigosBarras || []) {
            const sqlRequestCodigo = new sql.Request(transaction);
            sqlRequestCodigo.input('codigo_barras', sql.NVarChar, codigo.codigo_barras);
            sqlRequestCodigo.input('estado', sql.Int, codigo.estado);
            sqlRequestCodigo.input('ProductoId', sql.Int, productoId);
            
            let queryCodigo = '';
            if (codigo.id) {
                sqlRequestCodigo.input('id', sql.Int, codigo.id);
                queryCodigo = `UPDATE CodigosBarras set codigo_barras = @codigo_barras, estado = @estado, ProductoId = @ProductoId where id = @id`;
            } else {
                queryCodigo = `INSERT INTO CodigosBarras (codigo_barras, estado, ProductoId) VALUES (@codigo_barras, @estado, @ProductoId)`;
            }
            
            await sqlRequestCodigo.query(queryCodigo);
        }

        message = `Producto almacenado correctamente`;
        await transaction.commit();
        
        return {
            message,
            status: true,
            producto: null
        };            
    } catch (error: any) { // Cambiamos a 'any' temporalmente para acceder a las propiedades de mssql
        console.log("Error executing transaction: saveProductoTransaction");
        console.error(error);
        
        // Intentamos hacer rollback de forma segura
        if (transaction) {
            try { await transaction.rollback(); } catch(e) { console.error("Error en rollback", e); }
        }

        // 1. CAPTURA DEL ERROR ESPECÍFICO DE DUPLICADO
        // El número 2601 corresponde a "Infracción de la restricción UNIQUE INDEX"
        // El número 2627 corresponde a "Infracción de la restricción PRIMARY KEY / UNIQUE"
        if (error.number === 2601 || error.number === 2627) {
            // Intentamos extraer el valor duplicado del mensaje original usando una expresión regular
            const match = error.message.match(/\(([^)]+)\)/);
            const valorDuplicado = match ? match[1] : '';
            
            message = `El código de barras ${valorDuplicado ? `'${valorDuplicado}' ` : ''}ya está registrado en otro producto.`;
        } else {
            message = `${message} | ${error.message || JSON.stringify(error)}`;
        }
        
        return {
            message,
            status: false,
            producto: null
        };
    }
}

export async function saveSerieTransaction({ id, codigo_proposito, tipo_comprobante, serie, estado, descripcion, fecha_retroactiva }: ISerie): Promise<IDbResponse> {
    config.database = process.env.DB_DATABASE_AUXILIAR || "";
    const pool: ConnectionPool = await sql.connect(config);
    const transaction: Transaction = new sql.Transaction(pool);
    try {
        await transaction.begin();

        const excluirActual = id ? `AND id <> ${id}` : '';

        // Llave natural: codigo_proposito + tipo_comprobante + serie
        const dupRequest = new sql.Request(transaction);
        const duplicada = await dupRequest.query(`SELECT id FROM Series WHERE codigo_proposito = '${codigo_proposito}' AND tipo_comprobante = '${tipo_comprobante}' AND serie = '${serie}' ${excluirActual}`);
        if (duplicada.recordset.length > 0) {
            await transaction.rollback();
            return { success: false, message: 'Ya existe una serie con ese propósito, tipo de comprobante y serie' };
        }

        // Solo puede haber una serie activa por propósito + tipo de comprobante: activar esta
        // desactiva automáticamente cualquier otra que comparta esa llave.
        let desactivadas = 0;
        if (Number(estado) === 1) {
            const desactivarRequest = new sql.Request(transaction);
            const resultado = await desactivarRequest.query(`UPDATE Series SET estado = 0 WHERE codigo_proposito = '${codigo_proposito}' AND tipo_comprobante = '${tipo_comprobante}' AND estado = 1 ${excluirActual}`);
            desactivadas = resultado.rowsAffected[0] || 0;
        }

        const descripcionEscapada = (descripcion || '').replace(/'/g, "''");
        const fechaRetroactivaValor = fecha_retroactiva ? 1 : 0;
        const saveRequest = new sql.Request(transaction);
        const query = id
            ? `UPDATE Series SET estado = ${estado}, descripcion = '${descripcionEscapada}', fecha_retroactiva = ${fechaRetroactivaValor} WHERE id = ${id}`
            : `INSERT INTO Series (codigo_proposito, tipo_comprobante, serie, estado, descripcion, fecha_retroactiva) VALUES ('${codigo_proposito}', '${tipo_comprobante}', '${serie}', ${estado}, '${descripcionEscapada}', ${fechaRetroactivaValor})`;
        await saveRequest.query(query);

        await transaction.commit();
        const message = desactivadas > 0
            ? `Serie guardada correctamente. Se desactivó ${desactivadas === 1 ? 'la otra serie activa' : `las otras ${desactivadas} series activas`} de este propósito y tipo de comprobante`
            : 'Serie guardada correctamente';
        return { success: true, message };
    } catch (error) {
        console.error("Error executing transaction: saveSerieTransaction");
        console.error(error);
        try { await transaction.rollback(); } catch (e) { console.error("Error en rollback", e); }
        return {
            success: false,
            message: `Ocurrió un error al guardar la serie | ${error instanceof Error ? error.message : JSON.stringify(error)}`
        };
    }
}

export async function saveCompraTransaction(compra: ICompraForm): Promise<IDbResponse> {
    config.database = process.env.DB_DATABASE_AUXILIAR || "";
    const pool: ConnectionPool = await sql.connect(config);
    const transaction: Transaction = new sql.Transaction(pool);
    try {
        await transaction.begin();

        const total = compra.lineas.reduce((acc, linea) => acc + (linea.cantidad * linea.costo_unitario), 0);
        const proveedorEscapado = compra.proveedor.replace(/'/g, "''");
        const numeroComprobanteEscapado = (compra.numero_comprobante || '').replace(/'/g, "''");

        const sqlRequest = new sql.Request(transaction);
        sqlRequest.input('fecha', sql.NVarChar, compra.fecha);
        sqlRequest.input('numero_comprobante', sql.NVarChar, numeroComprobanteEscapado);
        sqlRequest.input('proveedor', sql.NVarChar, proveedorEscapado);
        sqlRequest.input('total', sql.Float, total);
        sqlRequest.input('UsuarioId', sql.Int, compra.UsuarioId);
        sqlRequest.input('fecha_registro', sql.NVarChar, toLocaleStorage(new Date()));
        const result = await sqlRequest.query(`INSERT INTO Compras (fecha, numero_comprobante, proveedor, total, UsuarioId, fecha_registro)
            OUTPUT INSERTED.id
            VALUES (@fecha, @numero_comprobante, @proveedor, @total, @UsuarioId, @fecha_registro)`);
        const compraId = result.recordset[0]?.id;

        for (const linea of compra.lineas) {
            const subtotal = linea.cantidad * linea.costo_unitario;
            const detalleRequest = new sql.Request(transaction);
            detalleRequest.input('CompraId', sql.Int, compraId);
            detalleRequest.input('ProductoId', sql.Int, linea.ProductoId);
            detalleRequest.input('cantidad', sql.Float, linea.cantidad);
            detalleRequest.input('costo_unitario', sql.Float, linea.costo_unitario);
            detalleRequest.input('subtotal', sql.Float, subtotal);
            await detalleRequest.query(`INSERT INTO ComprasDetalle (CompraId, ProductoId, cantidad, costo_unitario, subtotal)
                VALUES (@CompraId, @ProductoId, @cantidad, @costo_unitario, @subtotal)`);

            const stockRequest = new sql.Request(transaction);
            stockRequest.input('cantidad', sql.Float, linea.cantidad);
            stockRequest.input('ProductoId', sql.Int, linea.ProductoId);
            await stockRequest.query(`UPDATE Productos SET stock = stock + @cantidad WHERE id = @ProductoId`);
        }

        await transaction.commit();
        return { success: true, message: 'Compra registrada correctamente' };
    } catch (error) {
        console.error("Error executing transaction: saveCompraTransaction");
        console.error(error);
        try { await transaction.rollback(); } catch (e) { console.error("Error en rollback", e); }
        return {
            success: false,
            message: `Ocurrió un error al registrar la compra | ${error instanceof Error ? error.message : JSON.stringify(error)}`
        };
    }
}