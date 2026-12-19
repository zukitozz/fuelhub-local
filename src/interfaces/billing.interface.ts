export interface IBillingForm {
    tipoComprobante: string;
    tipoDocumento: string;
    numeroDocumento: string;
    razonSocial: string;
    placa: string;
    direccion: string;
    efectivo: number|string;
    tarjeta: number|string;
    yape: number|string;
    fechaEmision: string;
    // Observacion opcional del comprobante (se guarda en Comprobantes.comentario)
    observacion?: string;
    // Venta al credito (factura/boleta a un cliente con credito)
    esCredito?: boolean;
}