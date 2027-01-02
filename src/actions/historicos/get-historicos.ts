'use server';
import { IComprobanteAdminItem, IComprobanteHistorico, IReceptor } from '@/interfaces';
import { executeQuery } from '@/utils/db';
import { Constants } from '@/utils/constants';

interface TableResponseProductsProps {
  historicos: IComprobanteHistorico[];
  pageNumbers: number[];
}

export async function getHistoricos(page: number, perPage: number, fecha: string, numeracionComprobante?: string): Promise<TableResponseProductsProps> {
    const start = (page * perPage) - (perPage - 1);
    const end = (page * perPage);

    let filtroNumeracion = "";
    if (numeracionComprobante && numeracionComprobante.trim() !== "") {
        filtroNumeracion = ` AND c.numeracion_comprobante = '${numeracionComprobante.trim()}' or r.numero_documento = '${numeracionComprobante.trim()}'`;
    }

    try {
        const query = `select * from (SELECT 
                        c.id, c.tipo_comprobante AS tipo_codigo, c.IslaId, CASE c.tipo_comprobante WHEN '01' THEN 'FACTURA ELECTRÓNICA' WHEN '03' THEN 'BOLETA ELECTRÓNICA' WHEN '07' THEN 'NOTA DE CREDITO' WHEN '08' THEN 'NOTA DE DEBITO' WHEN '50' THEN 'NOTA DE DESPACHO' WHEN '51' THEN 'CALIBRACION' ELSE 'INTERNO' END as tipo_comprobante,
                        c.numeracion_comprobante,c.fecha_emision,c.tipo_moneda,c.tipo_operacion,c.tipo_nota,c.tipo_documento_afectado,c.fecha_documento_afectado,c.numeracion_documento_afectado,c.motivo_documento_afectado,c.total_gravadas,c.total_igv,c.total_venta,c.monto_letras,c.cadena_para_codigo_qr,c.codigo_hash,c.url,c.errors,CASE WHEN c.pdf_bytes IS NOT NULL THEN 1 ELSE 0 END as pdf_bytes,c.id_abastecimiento,c.pistola,c.codigo_combustible,c.dec_combustible,c.volumen,c.fecha_abastecimiento,c.tiempo_abastecimiento,c.volumen_tanque,c.comentario,c.pago_tarjeta,c.pago_efectivo,c.pago_yape,c.placa,c.billete,c.producto_precio,c.ruc,c.enviado,c.estado_nota_despacho,c.comprobante_nota_despacho,c.fecha_facturado_nota_despacho,c.ReceptorId,c.UsuarioId,c.CierreturnoId,c.fecha_hora,c.gravadas,c.igv,c.total,c.inicio_medidor,c.fin_medidor,c.xml_envio,
                        CASE WHEN c.errors LIKE '%${Constants.NC_ESPERANDO_MARCA}%' THEN 1 ELSE 0 END as esperando,
                        CASE WHEN c.errors LIKE '${Constants.BOLETA_ANULADA_MARCA}%' THEN 1 ELSE 0 END as anulada,
                        (SELECT TOP 1 nc.numeracion_comprobante FROM Comprobantes nc
                            WHERE nc.tipo_comprobante = '07' AND nc.numeracion_documento_afectado = c.numeracion_comprobante
                            AND nc.errors LIKE '%${Constants.NC_ESPERANDO_MARCA}%') as nc_en_espera,
                        t.turno, t.isla, u.nombre as usuario,
                        ROW_NUMBER() OVER (ORDER BY c.fecha_hora DESC) AS RowNum 
                        FROM Comprobantes c
                        LEFT JOIN Cierreturnos t on c.CierreturnoId = t.id 
                        INNER JOIN Usuarios u on c.UsuarioId = u.id 
                        INNER JOIN Receptores r on c.ReceptorId = r.id 
                        WHERE CAST(c.fecha_emision AS DATE) = '${fecha}' ${filtroNumeracion}
                        ) as Result WHERE RowNum BETWEEN ${start} AND ${end} order by fecha_hora desc;`

        const historicos = await executeQuery<IComprobanteHistorico[]>(
            process.env.DB_DATABASE_AUXILIAR||"", 
            query
        );        

        const total = await executeQuery<[]>(
            process.env.DB_DATABASE_AUXILIAR||"", 
            `SELECT c.id FROM Comprobantes c LEFT JOIN Cierreturnos t on c.CierreturnoId = t.id INNER JOIN Usuarios u on c.UsuarioId = u.id WHERE CAST(c.fecha_emision AS DATE) = '${fecha}'`
        );
                
        const pageNumbers = [];
        for (let i = 1; i <= Math.ceil(total.length / perPage); i++) {
            pageNumbers.push(i);
        }

    await Promise.all(
        historicos.map(async historico => {
            const detalle = await executeQuery<IComprobanteAdminItem[]>(
                process.env.DB_DATABASE_AUXILIAR||"", 
                `
                    select id,cantidad,valor_unitario,precio_unitario,igv,descripcion,codigo_producto,placa,medida,total_unitario,dec_cantidad,dec_sub_total,dec_total,dec_igv,valor_venta,precio_venta,valor,precio,igv_venta,codigo,cantidad_venta 
                    from Items 
                    where ComprobanteId = ${historico.id};
                `
            );
            historico.items = detalle;
            const receptor = await executeQuery<IReceptor[]>(
                process.env.DB_DATABASE_AUXILIAR||"", 
                `
                    select id,numero_documento,tipo_documento,razon_social,direccion,correo,placa 
                    from Receptores
                    where id = ${historico.ReceptorId};
                `
            );            
            historico.Receptor = receptor[0];
            return historico;
    }))        

        // Correcciones solicitadas por los griferos. Va aparte y dentro de un try: si la tabla todavia
        // no existe en esta estacion, el historico debe seguir funcionando sin ese dato.
        try {
            const ids = historicos.map(h => Number(h.id)).filter(id => Number.isInteger(id) && id > 0);
            if (ids.length > 0) {
                const correcciones = await executeQuery<{ id: number; ComprobanteId: number; estado: 'PENDIENTE' | 'APROBADA' | 'RECHAZADA' }[]>(
                    process.env.DB_DATABASE_AUXILIAR||"",
                    `SELECT id, ComprobanteId, estado FROM SolicitudesCorreccion WHERE ComprobanteId IN (${ids.join(',')})`
                );
                const porComprobante = new Map(correcciones.map(c => [c.ComprobanteId, c]));
                historicos.forEach(h => {
                    const c = porComprobante.get(Number(h.id));
                    h.correccion_id = c?.id ?? null;
                    h.correccion_estado = c?.estado ?? null;
                });
            }
        } catch {
            // tabla SolicitudesCorreccion inexistente: sin correcciones que mostrar
        }

        // Boletas que se modifican sin nota de credito (mismas condiciones que anulableSinNotaCredito en
        // actions/correcciones) y las ya anuladas asi. La anulacion se lee de la tabla y no de errors: si la boleta se
        // anulo antes de enviarse, el facturador borra errors al confirmar el envio. Sin la tabla, todo sigue como antes.
        try {
            const ids = historicos.map(h => Number(h.id)).filter(id => Number.isInteger(id) && id > 0);
            if (ids.length > 0) {
                const boletas = await executeQuery<{ id: number; anulada: number; anulable: number }[]>(
                    process.env.DB_DATABASE_AUXILIAR||"",
                    `SELECT c.id,
                            CASE WHEN a.nuevo_numeracion IS NOT NULL THEN 1 ELSE 0 END AS anulada,
                            CASE WHEN a.id IS NULL
                                  AND CAST(c.fecha_emision AS date) = CAST(DATEADD(hour, -5, GETUTCDATE()) AS date)
                                  AND CAST(DATEADD(hour, -5, GETUTCDATE()) AS time) < CAST('${Constants.HORA_LIMITE_ANULACION_BOLETA}' AS time)
                                 THEN 1 ELSE 0 END AS anulable
                     FROM Comprobantes c LEFT JOIN AnulacionesBoleta a ON a.ComprobanteId = c.id
                     WHERE c.tipo_comprobante = '03' AND c.id IN (${ids.join(',')})`
                );
                const porId = new Map(boletas.map(b => [Number(b.id), b]));
                historicos.forEach(h => {
                    const b = porId.get(Number(h.id));
                    if (b?.anulada) h.anulada = 1;
                    h.anulable_sin_nc = b?.anulable ?? 0;
                });
            }
        } catch {
            // tabla AnulacionesBoleta inexistente: las boletas se modifican con nota de credito
        }

        return {
            historicos : historicos as IComprobanteHistorico[],
            pageNumbers
        }
    } catch (error) {
        console.error("Error fetching getHistoricos:");
        console.error(JSON.stringify(error));
        throw error;
    }
}

export async function getHistoricoById(id: number): Promise<IComprobanteHistorico> {
    try {
        const data = await executeQuery<IComprobanteHistorico[]>(
            process.env.DB_DATABASE_AUXILIAR||"", 
            `SELECT * FROM Comprobantes WHERE id = ${id}`
        );

        const historico: IComprobanteHistorico = data[0];

        const detalle = await executeQuery<IComprobanteAdminItem[]>(
            process.env.DB_DATABASE_AUXILIAR||"", 
            `
                select id,cantidad,valor_unitario,precio_unitario,igv,descripcion,codigo_producto,placa,medida,total_unitario,dec_cantidad,dec_sub_total,dec_total,dec_igv,valor_venta,precio_venta,valor,precio,igv_venta,codigo,cantidad_venta 
                from Items 
                where ComprobanteId = ${historico.id};
            `
        );
        historico.items = detalle;
        const receptor = await executeQuery<IReceptor[]>(
            process.env.DB_DATABASE_AUXILIAR||"", 
            `
                select id,numero_documento,tipo_documento,razon_social,direccion,correo,placa 
                from Receptores
                where id = ${historico.ReceptorId};
            `
        );
        historico.Receptor = receptor[0];

        return historico;
    } catch (error) {
        console.error("Error fetching getHistoricoById:");
        console.error(JSON.stringify(error));
        throw error;
    }
}