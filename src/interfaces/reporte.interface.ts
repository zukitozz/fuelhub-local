export type TipoMovimientoCierreDiario = 'VENTA' | 'DESPACHO' | 'SERAFIN' | 'CREDITO';

export interface IReporteCierreDiarioDetalle {
    codigo: string;
    producto: string;
    medida: string;
    tipo: TipoMovimientoCierreDiario;
    ventas: number;
    volumen: number;
    soles: number;
    // Precio por unidad (PPU) de la tabla Productos; null si el codigo ya no existe
    precio: number | null;
}

// Comprobantes distintos por tipo de movimiento, separando combustible de otros
// productos. Un comprobante puede llevar varios productos, asi que el total de una
// seccion no es la suma de las filas.
export interface IReporteCierreDiarioConteo {
    tipo: TipoMovimientoCierreDiario;
    es_combustible: number;
    ventas: number;
}

// Factura emitida ese dia que consolida notas de despacho (la emite el administrador/servidor, sin turno)
export interface IReporteFacturaDespacho {
    factura: string;
    cliente: string | null;
    notas: number;
    total_notas: number;
    total_factura: number;
}

export interface IReporteCierreDiario {
    detalle: IReporteCierreDiarioDetalle[];
    conteos: IReporteCierreDiarioConteo[];
    facturasDespacho: IReporteFacturaDespacho[];
}

//Una fila por item del comprobante: los importes salen del item (valor_venta / igv_venta),
//que suman exactamente los totales del comprobante, para que la columna no duplique montos.
export interface IReporteDeclaracionMensual {
    //id y total_venta son del comprobante: sirven para agrupar las filas (que vienen
    //abiertas por item) al mostrarlas en la tabla de pantalla.
    id: number;
    hora: string;
    total_venta: number;
    volumen: number;
    //fecha_emision y fecha_documento_afectado son columnas 'date' en SQL Server:
    //el driver las entrega como Date, no como texto.
    fecha_emision: string | Date;
    numeracion_comprobante: string;
    numero_documento: string;
    razon_social: string;
    descripcion: string;
    valor_venta: number;
    igv_venta: number;
    fecha_documento_afectado: string | Date;
    numeracion_documento_afectado: string;
    tipo_moneda: string;
    pago_efectivo: number;
    pago_tarjeta: number;
    pago_yape: number;
    //RUC del emisor: es el mismo en todas las filas
    ruc: string;
    //EMITIDO, o RECHAZADO SUNAT / NO ENVIADO SUNAT si la factura fue reemitida (sale con montos en 0)
    estado: string;
    //En la original: la factura que la reemplaza. En la nueva: la original que reemplaza
    reemplazo: string | null;
}

export interface IReporteCierreTurno {
    turno: string;
    fecha: string;
    nombre: string;
    efectivo: number;
    yape: number;
    tarjeta: number;
    total: number;
}

export interface IReporteCierreTurnoProductos {
    turno: string;
    producto: string;
    total_cantidad: number;
    total_soles: number;
    despacho_cantidad: number;
    despacho_soles: number;
    calibracion_cantidad: number;
    calibracion_soles: number;
}

export interface IReporteComprobantes {
    id: number;
    fecha: string;
    comprobante: string;
    receptor: string;
    usuario: string;
    url: string;
    total: number;
    // Productos del comprobante, separados por coma cuando lleva mas de uno
    productos: string;
    numero_documento: string;
    placa: string | null;
    dec_combustible: string | null;
    // Cantidad e isla del producto combustible del comprobante (no de los demas
    // productos que pueda llevar, ej. market)
    cantidad: number;
    isla: string | null;
    // Precio unitario del producto combustible unicamente: si el comprobante lleva
    // mas de un producto (ej. combustible + market), no se mezcla con los otros precios
    precio_producto: number | null;
    pago_efectivo: number;
    pago_tarjeta: number;
    pago_yape: number;
    // Numero de la factura que reemplaza a esta si fue reemitida (sale con montos en 0); null en el resto
    reemitida_en: string | null;
    // Datos del despacho en el surtidor: hora de inicio y fin, lectura del totalizador y
    // pistola. Llegan como texto ya formateado desde el SQL.
    pistola: number | null;
    inicio_despacho: string | null;
    fin_despacho: string | null;
    hora_emision: string | null;
    inicio_medidor: number | null;
    fin_medidor: number | null;
}