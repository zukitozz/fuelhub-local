// Una factura solo se emite a un cliente con RUC (11 dígitos). La pantalla de venta ya lo
// valida, pero el 17/12 y el 21/12/2026 en Pachacútec se guardaron facturas a "clientes
// varios" (documento '0'): el facturador no las envía, SUNAT nunca las recibe y al vencer el
// plazo de 3 días hay que reemplazarlas por una boleta. Por eso se valida también al guardar,
// antes de consumir el correlativo, venga de la pantalla que venga.
export const MENSAJE_FACTURA_SIN_RUC = 'La factura se emite solo con RUC (11 dígitos). Para clientes varios o con DNI, emita una boleta.';

export const facturaSinRuc = (tipoComprobante: string, numeroDocumento: string | null | undefined): boolean =>
    tipoComprobante === '01' && !/^\d{11}$/.test((numeroDocumento ?? '').trim());
