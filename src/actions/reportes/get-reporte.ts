"use server";
import { executeQuery } from '@/utils/db';
import { IReporteCierreDiario, IReporteCierreDiarioConteo, IReporteCierreDiarioDetalle, IReporteFacturaDespacho, IReporteCierreTurno, IReporteCierreTurnoProductos, IReporteComprobantes, IReporteDeclaracionMensual } from "@/interfaces";

export async function obtieneReporteCierreDiarioDetallado(fecha: string): Promise<IReporteCierreDiario> {
    const date: Date = new Date(fecha);
    date.setDate(date.getDate() + Number.parseInt(process.env.NEXT_PUBLIC_CIERRE_DIA || "0"));
    const nextDayString: string = date.toISOString().split('T')[0];
    // Volumen y soles salen del snapshot del cierre (Cierreturnosdetalle), igual que el reporte anterior:
    // los comprobantes de dias ya cerrados pueden haber sido purgados. Solo el conteo de ventas,
    // que el snapshot no guarda, se trae de Comprobantes y queda en 0 si ya no existen.
    const query =     `
            with detalle as (
                select ctd.codigo, ctd.producto, ISNULL(ctd.medida,'') as medida, m.tipo, m.cantidad, m.soles
                from Cierreturnos t
                inner join Cierredias d on t.CierrediaId = d.id
                inner join Cierreturnosdetalle ctd on t.id = ctd.CierreturnoId
                cross apply (values
                    ('VENTA', ctd.total_cantidad, ctd.total_soles),
                    ('DESPACHO', ctd.despacho_cantidad, ctd.despacho_soles),
                    ('SERAFIN', ctd.calibracion_cantidad, ctd.calibracion_soles),
                    ('CREDITO', ISNULL(ctd.credito_cantidad, 0), ISNULL(ctd.credito_soles, 0))
                ) m(tipo, cantidad, soles)
                where CAST(d.fecha AS DATE) = '${nextDayString}'
            ),
            conteo as (
                select i.codigo_producto as codigo, i.descripcion as producto,
                CASE when c.es_credito = 1 and c.tipo_comprobante in ('01','03') then 'CREDITO' when c.tipo_comprobante = '50' then 'DESPACHO' when c.tipo_comprobante = '51' then 'SERAFIN' else 'VENTA' END as tipo,
                COUNT(distinct c.id) as ventas
                from Comprobantes c
                inner join Items i on c.id = i.ComprobanteId
                inner join Cierreturnos t on c.CierreturnoId = t.id
                inner join Cierredias d on t.CierrediaId = d.id
                where CAST(d.fecha AS DATE) = '${nextDayString}' and c.tipo_comprobante in ('01','03','50','51','52')
                group by i.codigo_producto, i.descripcion,
                CASE when c.es_credito = 1 and c.tipo_comprobante in ('01','03') then 'CREDITO' when c.tipo_comprobante = '50' then 'DESPACHO' when c.tipo_comprobante = '51' then 'SERAFIN' else 'VENTA' END
            )
            select agrupado.codigo, agrupado.producto, agrupado.medida, agrupado.tipo,
            ISNULL(conteo.ventas, 0) as ventas, agrupado.volumen, agrupado.soles, p.precio
            from (
                select codigo, producto, medida, tipo, SUM(cantidad) as volumen, SUM(soles) as soles
                from detalle group by codigo, producto, medida, tipo
            ) agrupado
            left join Productos p on p.codigo = agrupado.codigo
            left join conteo on conteo.codigo = agrupado.codigo
                and conteo.producto = agrupado.producto
                and conteo.tipo = agrupado.tipo
            where agrupado.volumen <> 0 or agrupado.soles <> 0
            order by agrupado.tipo, agrupado.producto
        `;
    // El total de ventas de una seccion no es la suma de sus filas: un comprobante puede
    // llevar varios productos y se contaria una vez por cada uno.
    const queryConteo = `
            select
            CASE when c.es_credito = 1 and c.tipo_comprobante in ('01','03') then 'CREDITO' when c.tipo_comprobante = '50' then 'DESPACHO' when c.tipo_comprobante = '51' then 'SERAFIN' else 'VENTA' END as tipo,
            CASE when i.medida = 'GLL' then 1 else 0 END as es_combustible,
            COUNT(distinct c.id) as ventas
            from Comprobantes c
            inner join Items i on c.id = i.ComprobanteId
            inner join Cierreturnos t on c.CierreturnoId = t.id
            inner join Cierredias d on t.CierrediaId = d.id
            where CAST(d.fecha AS DATE) = '${nextDayString}' and c.tipo_comprobante in ('01','03','50','51','52')
            group by
            CASE when c.es_credito = 1 and c.tipo_comprobante in ('01','03') then 'CREDITO' when c.tipo_comprobante = '50' then 'DESPACHO' when c.tipo_comprobante = '51' then 'SERAFIN' else 'VENTA' END,
            CASE when i.medida = 'GLL' then 1 else 0 END
        `;

    // Facturas del dia que consolidan notas de despacho. Esas facturas no pertenecen a un turno (no las emite un
    // grifero), asi que no salen del cierre: se buscan por la fecha en que se facturaron las notas.
    const fechaFacturado = /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : null;
    const queryFacturasDespacho = `
            select f.numeracion_comprobante as factura, r.razon_social as cliente, f.total as total_factura,
                   COUNT(n.id) as notas, SUM(n.total) as total_notas
            from Comprobantes n
            inner join Comprobantes f on f.numeracion_comprobante = n.comprobante_nota_despacho and f.tipo_comprobante = '01'
            left join Receptores r on r.id = f.ReceptorId
            where n.tipo_comprobante = '50' and n.estado_nota_despacho = 1
              and CAST(n.fecha_facturado_nota_despacho AS DATE) = '${fechaFacturado}'
            group by f.numeracion_comprobante, r.razon_social, f.total
            order by f.numeracion_comprobante
        `;

    const db = process.env.DB_DATABASE_AUXILIAR||"";
    const [detalle, conteos, facturasDespacho] = await Promise.all([
        executeQuery<IReporteCierreDiarioDetalle[]>(db, query),
        executeQuery<IReporteCierreDiarioConteo[]>(db, queryConteo),
        fechaFacturado ? executeQuery<IReporteFacturaDespacho[]>(db, queryFacturasDespacho) : Promise.resolve([] as IReporteFacturaDespacho[]),
    ]);
    return { detalle, conteos, facturasDespacho };
}

// La tabla Reemisiones (docs/sql/reemisiones.sql) puede no existir aun en una estacion: sin ella los reportes salen como antes
async function existeTablaReemisiones(db: string): Promise<boolean> {
    return (await executeQuery<{ existe: number }[]>(db,
        `select case when OBJECT_ID('dbo.Reemisiones', 'U') is null then 0 else 1 end as existe`))?.[0]?.existe === 1;
}

// Igual con AnulacionesBoleta (docs/sql/anulaciones-boleta.sql)
async function existeTablaAnulaciones(db: string): Promise<boolean> {
    return (await executeQuery<{ existe: number }[]>(db,
        `select case when OBJECT_ID('dbo.AnulacionesBoleta', 'U') is null then 0 else 1 end as existe`))?.[0]?.existe === 1;
}

export async function obtieneReporteDeclaracionMensual(fecha: string): Promise<IReporteDeclaracionMensual[]> {
    const split_fecha = fecha.split("-");
    const db = process.env.DB_DATABASE_AUXILIAR||"";
    //Facturas reemitidas (docs/sql/reemisiones.sql): la original no aceptada por SUNAT sale con estado y montos en 0,
    //y la nueva con el numero de la original en "reemplazo", asi el total del mes no se duplica. Si la tabla aun no
    //existe en la estacion, el reporte sale como antes.
    const existeReemisiones = await existeTablaReemisiones(db);
    //signo: -1 nota de credito, 0 factura original reemitida (no vale para SUNAT), 1 el resto
    const signo = existeReemisiones
        ? `(case when ro.id is not null then 0 when tipo_comprobante = '07' then -1 else 1 end)`
        : `(case when tipo_comprobante = '07' then -1 else 1 end)`;
    const columnasReemision = existeReemisiones
        ? `case when ro.id is null then 'EMITIDO' when ro.motivo = 'NO_ENVIADA_EN_PLAZO' then 'NO ENVIADO SUNAT' else 'RECHAZADO SUNAT' end as estado,
           ISNULL(ro.nuevo_numeracion, rn.numeracion_original) as reemplazo`
        : `'EMITIDO' as estado, cast(null as nvarchar(20)) as reemplazo`;
    const joinsReemision = existeReemisiones
        ? `left join Reemisiones ro on ro.ComprobanteId = c.id and ro.estado = 'EMITIDA'
           left join Reemisiones rn on rn.nuevo_id = c.id`
        : '';
    //Boleta modificada sin nota de credito: no cuenta como venta, la reemplaza el comprobante nuevo. Se mira la tabla y no
    //errors, que el facturador borra si confirma el envio despues de la anulacion.
    const filtroAnuladas = await existeTablaAnulaciones(db)
        ? `and not exists (select 1 from AnulacionesBoleta ab where ab.ComprobanteId = c.id and ab.nuevo_numeracion is not null)`
        : '';
    const filtroErrores = existeReemisiones
        ? `(ISNULL(c.errors, '') = '' or ro.id is not null)`
        : `ISNULL(c.errors, '') = ''`;
    const cierres = await executeQuery<IReporteDeclaracionMensual[]>(
        db,
        `
            select
                c.id, c.fecha_emision, LEFT(convert(varchar,c.fecha_hora,108), 8) as hora,
                CAST(c.total_venta as decimal(18,2)) * ${signo} as total_venta,
                ${existeReemisiones ? 'case when ro.id is not null then 0 else c.volumen end' : 'c.volumen'} as volumen,
                c.numeracion_comprobante,
                r.numero_documento, r.razon_social,
                i.descripcion,
                CAST(ISNULL(i.valor_venta, 0) as decimal(18,2)) * ${signo} as valor_venta,
                CAST(ISNULL(i.igv_venta, 0) as decimal(18,2)) * ${signo} as igv_venta,
                c.fecha_documento_afectado, c.numeracion_documento_afectado,
                c.tipo_moneda,
                CAST(ISNULL(c.pago_efectivo, 0) as decimal(18,2)) as pago_efectivo,
                CAST(ISNULL(c.pago_tarjeta, 0) as decimal(18,2)) as pago_tarjeta,
                CAST(ISNULL(c.pago_yape, 0) as decimal(18,2)) as pago_yape,
                c.ruc,
                ${columnasReemision}
            from Comprobantes c
            inner join Receptores r on c.ReceptorId = r.id
            inner join Items i on i.ComprobanteId = c.id
            ${joinsReemision}
            where YEAR(fecha_emision) = '${split_fecha[0]}' and MONTH(fecha_emision) = '${split_fecha[1]}' and tipo_comprobante in ('01','03','07') and ${filtroErrores} ${filtroAnuladas}
            order by c.fecha_emision, c.id, i.id;
        `
    );
    return cierres;
}

export async function obtieneReporteCierrePorDia(fecha: string): Promise<IReporteCierreTurno[]> { 
    const date: Date = new Date(fecha);
    date.setDate(date.getDate() + Number.parseInt(process.env.NEXT_PUBLIC_CIERRE_DIA || "0"));
    const nextDayString: string = date.toISOString().split('T')[0];
    const query =     `
        select t.turno, t.fecha, u.nombre,t.efectivo, t.tarjeta, t.yape, t.total
        from Cierreturnos t 
        inner join Cierredias di on di.id=t.CierrediaId 
        inner join Usuarios u on t.UsuarioId = u.id 
        where CAST(di.fecha AS DATE) = '${nextDayString}' order by t.fecha asc
        `;
    const cierres = await executeQuery<IReporteCierreTurno[]>(
        process.env.DB_DATABASE_AUXILIAR||"", query
    );    
    return cierres;
}

export async function obtieneReporteCierreTurnosProductosPorDia(fecha: string, includeProducts: boolean): Promise<IReporteCierreTurnoProductos[]> { 
    const date: Date = new Date(fecha);
    date.setDate(date.getDate() + Number.parseInt(process.env.NEXT_PUBLIC_CIERRE_DIA || "0"));
    const nextDayString: string = date.toISOString().split('T')[0];    
    const query =     `
        select t.turno, d.producto, sum(d.total_cantidad) as total_cantidad, sum(d.total_soles) as total_soles, sum(despacho_cantidad) as despacho_cantidad, sum(despacho_soles) as despacho_soles, sum(calibracion_cantidad) as calibracion_cantidad, sum(calibracion_soles) as calibracion_soles
        from Cierreturnos t 
        inner join Cierredias di on di.id=t.CierrediaId 
        inner join Cierreturnosdetalle d on t.id = d.CierreturnoId 
        where CAST(di.fecha AS DATE) = '${nextDayString}' ${includeProducts?"":"and d.medida = 'GLL' "}
        group by d.producto, t.turno 
        `;
    const cierres = await executeQuery<IReporteCierreTurnoProductos[]>(
        process.env.DB_DATABASE_AUXILIAR||"", query
    );    
    return cierres;
}
interface IFiltrosReporteComprobantes {
    boletas: boolean;
    factura: boolean;
    notasCredito: boolean;
    notasDespacho: boolean;
    calibracion: boolean;
    fechaInicio: string;
    fechaFin: string;
    usuario: string;
    ruc: string;
}
interface IParametrosReporteComprobantes extends IFiltrosReporteComprobantes {
    page: number;
    perPage: number;
}
interface IReporteComprobantesResponse {
    comprobantes: IReporteComprobantes[];
    pageNumbers: number[];
    totalGeneral: number;
    totalEfectivo: number;
    totalTarjeta: number;
    totalYape: number;
}

function construyeWhereComprobantes({ boletas, factura, notasCredito, notasDespacho, calibracion, fechaInicio, fechaFin, usuario, ruc }: IFiltrosReporteComprobantes): string {
    let conditions = '';
    let where = 'where 1=1';
    if(fechaInicio) where += ` and c.fecha_emision >= '${fechaInicio}'`;
    if(fechaFin) where += ` and c.fecha_emision <= '${fechaFin}'`;
    if(usuario) where += ` and c.UsuarioId = '${usuario}'`;
    if(ruc) where += ` and r.numero_documento = '${ruc}'`;
    if(boletas || factura || notasCredito || notasDespacho || calibracion){
        if(boletas) conditions += `c.tipo_comprobante = '03' OR `;
        if(factura) conditions += `c.tipo_comprobante = '01' OR `;
        if(notasCredito) conditions += `c.tipo_comprobante = '07' OR `;
        if(notasDespacho) conditions += `c.tipo_comprobante = '50' OR `;
        if(calibracion) conditions += `c.tipo_comprobante = '51' OR `;
        where += ` and (${conditions.slice(0, -4)})`; // Eliminar el último " OR "
    } else {
        where += ` and 1=0`;
    }
    return where;
}

// Factura original ya reemitida: la reemplaza la nueva, asi que sale en 0 (y marcada con reemitida_en) para no sumar la
// venta dos veces. Solo al mostrar: los montos guardados y los cierres no cambian.
const JOIN_REEMITIDA = `left join Reemisiones ro on ro.ComprobanteId = c.id and ro.estado = 'EMITIDA'`;
const ceroSiReemitida = (existeReemisiones: boolean, valor: string) =>
    existeReemisiones ? `(case when ro.id is not null then 0 else ${valor} end)` : valor;

// Reutilizado por obtieneReporteComprobantes (paginado) y obtieneReporteComprobantesExport
// (todos los registros, sin paginar, para el Excel).
const selectComprobantes = (existeReemisiones: boolean) => `
    c.id as id, numeracion_comprobante as comprobante, c.fecha_hora as fecha, fecha_abastecimiento as fechahora, r.numero_documento, r.razon_social as receptor, c.placa, c.dec_combustible,
    ISNULL(STUFF((
        select ', ' + i.descripcion
        from Items i where i.ComprobanteId = c.id
        for xml path(''), type).value('.', 'nvarchar(max)'), 1, 2, ''), '') as productos,
    ${ceroSiReemitida(existeReemisiones, 'c.total')} as total, u.nombre as usuario, c.url,
    --En ventas de combustible la cantidad y el precio salen del despacho (volumen de la
    --cabecera y el item que calza con codigo_combustible). En ventas sin combustible
    --(market) esos campos vienen vacios, asi que se toman de los items: la cantidad es la
    --suma y el precio solo se muestra si todos los items valen lo mismo, para no inventar
    --un promedio cuando el comprobante lleva productos distintos.
    ${ceroSiReemitida(existeReemisiones, 'CASE when c.volumen > 0 then c.volumen else ISNULL(it.cantidad, 0) END')} as cantidad,
    isla.nombre as isla,
    ISNULL(fp.precio_unitario, CASE when it.precio_min = it.precio_max then it.precio_min END) as precio_producto,
    ${ceroSiReemitida(existeReemisiones, 'ISNULL(c.pago_efectivo, 0)')} as pago_efectivo,
    ${ceroSiReemitida(existeReemisiones, 'ISNULL(c.pago_tarjeta, 0)')} as pago_tarjeta,
    ${ceroSiReemitida(existeReemisiones, 'ISNULL(c.pago_yape, 0)')} as pago_yape,
    ${existeReemisiones ? 'ro.nuevo_numeracion' : 'cast(null as nvarchar(20))'} as reemitida_en,
    c.pistola,
    --Las fechas son datetimeoffset guardadas como hora local con offset +00:00: se
    --convierten a texto en el SQL para que el Excel muestre la misma hora que la pantalla
    --y no la reinterprete con la zona horaria del navegador.
    --El surtidor informa la hora en que termino el despacho (fecha_abastecimiento) y
    --cuantos segundos duro (tiempo_abastecimiento), asi que el inicio se calcula restando.
    CONVERT(varchar(19), DATEADD(second, -ISNULL(c.tiempo_abastecimiento, 0), c.fecha_abastecimiento), 120) as inicio_despacho,
    CONVERT(varchar(19), c.fecha_abastecimiento, 120) as fin_despacho,
    CONVERT(varchar(8), c.fecha_hora, 108) as hora_emision,
    c.inicio_medidor, c.fin_medidor
`;
const fromComprobantes = (existeReemisiones: boolean) => `
    from Comprobantes c
    inner join Receptores r on c.ReceptorId = r.id
    inner join Usuarios u on c.UsuarioId = u.id
    left join Islas isla on c.IslaId = isla.id
    ${existeReemisiones ? JOIN_REEMITIDA : ''}
    outer apply (
        select TOP 1 CAST(i.precio_unitario as float) as precio_unitario
        from Items i
        where i.ComprobanteId = c.id and i.codigo_producto = c.codigo_combustible
    ) fp
    outer apply (
        select SUM(CAST(i.cantidad_venta as float)) as cantidad,
               MIN(CAST(i.precio as float)) as precio_min,
               MAX(CAST(i.precio as float)) as precio_max
        from Items i
        where i.ComprobanteId = c.id
    ) it
`;

export async function obtieneReporteComprobantes({ page, perPage, ...filtros }: IParametrosReporteComprobantes): Promise<IReporteComprobantesResponse> {
    const where = construyeWhereComprobantes(filtros);
    const db = process.env.DB_DATABASE_AUXILIAR||"";

    const existeReemisiones = await existeTablaReemisiones(db);

    //Mismo WHERE que la consulta principal pero sin traer columnas de mas: sirve para
    //saber cuantas paginas hay y los totales (general y por tipo de pago) de TODOS los
    //registros filtrados, no solo los de la pagina actual.
    const totalResult = await executeQuery<{ total: number, totalGeneral: number, totalEfectivo: number, totalTarjeta: number, totalYape: number }[]>(db, `
        select COUNT(*) as total, ISNULL(SUM(${ceroSiReemitida(existeReemisiones, 'c.total')}), 0) as totalGeneral,
        ISNULL(SUM(${ceroSiReemitida(existeReemisiones, 'c.pago_efectivo')}), 0) as totalEfectivo,
        ISNULL(SUM(${ceroSiReemitida(existeReemisiones, 'c.pago_tarjeta')}), 0) as totalTarjeta,
        ISNULL(SUM(${ceroSiReemitida(existeReemisiones, 'c.pago_yape')}), 0) as totalYape
        from Comprobantes c
        inner join Receptores r on c.ReceptorId = r.id
        ${existeReemisiones ? JOIN_REEMITIDA : ''}
        ${where}
    `);
    const total = totalResult[0]?.total || 0;
    const totalGeneral = totalResult[0]?.totalGeneral || 0;
    const totalEfectivo = totalResult[0]?.totalEfectivo || 0;
    const totalTarjeta = totalResult[0]?.totalTarjeta || 0;
    const totalYape = totalResult[0]?.totalYape || 0;
    const pageNumbers: number[] = [];
    for (let i = 1; i <= Math.ceil(total / perPage); i++) { pageNumbers.push(i); }

    const start = (page * perPage) - (perPage - 1);
    const end = page * perPage;

    //dec_combustible solo se llena en ventas de combustible, por eso los productos se
    //arman desde Items. Se usa FOR XML PATH y no STRING_AGG porque el servidor es
    //SQL Server 2012 y esa funcion recien existe desde la 2017.
    //cantidad/isla salen directo de la cabecera de Comprobantes (volumen, IslaId): ya
    //corresponden solo al producto combustible del abastecimiento, no a otros productos
    //(ej. market) que pueda llevar el mismo comprobante.
    //precio_producto se obtiene aparte, cruzando Items por codigo_producto = codigo_combustible,
    //para no mezclarlo con el precio de esos otros productos cuando hay mas de uno.
    //Se pagina con ROW_NUMBER (no OFFSET/FETCH) para mantenerse consistente con el resto
    //del codigo (getGastos/getDepositos) y porque el server es SQL Server 2012.
    const query = `
        select * from (
            select ${selectComprobantes(existeReemisiones)}, ROW_NUMBER() OVER (ORDER BY c.id DESC) AS RowNum
            ${fromComprobantes(existeReemisiones)}
            ${where}
        ) Result
        where RowNum between ${start} and ${end}
        order by RowNum
        `;
    const comprobantes = await executeQuery<IReporteComprobantes[]>(db, query);

    return { comprobantes, pageNumbers, totalGeneral, totalEfectivo, totalTarjeta, totalYape };
}

// Para el Excel: trae TODOS los registros que calzan con el filtro, sin paginar (a
// diferencia de obtieneReporteComprobantes, que solo trae la pagina que se ve en pantalla).
export async function obtieneReporteComprobantesExport(filtros: IFiltrosReporteComprobantes): Promise<IReporteComprobantes[]> {
    const where = construyeWhereComprobantes(filtros);
    const db = process.env.DB_DATABASE_AUXILIAR||"";

    const existeReemisiones = await existeTablaReemisiones(db);

    const query = `
        select ${selectComprobantes(existeReemisiones)}
        ${fromComprobantes(existeReemisiones)}
        ${where}
        order by c.id desc
        `;
    return await executeQuery<IReporteComprobantes[]>(db, query);
}