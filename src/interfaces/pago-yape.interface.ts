export type EstadoPagoYape = 'PENDIENTE' | 'CONCILIADO' | 'EXPIRADO' | 'AMBIGUO' | 'ERROR';

// Yape de una venta pendiente de confirmar contra PayHub (barra lateral del grifero)
export interface IPagoYape {
    id: number;
    ComprobanteId: number;
    UsuarioId: number;
    IslaId: number | null;
    numeracion: string;
    // Parte de la venta pagada con Yape
    monto: number;
    // Lo que el cliente debe yapear: PayHub puede sumar centimos para distinguir cobros iguales
    monto_a_cobrar: number | null;
    cobro_id: string | null;
    // Id del Yape en PayHub cuando el cobro ya se confirmo
    pago_id: string | null;
    estado: EstadoPagoYape;
    expira_en: string | null;
    conciliado_en: string | null;
    // Nombre de quien yapeo, enmascarado por PayHub (ej. "Juan P*")
    pagador: string | null;
    // La notificacion de Yape normalmente no lo trae
    codigo_operacion: string | null;
    // Hora en que el celular de la caja detecto el pago
    pagado_en: string | null;
    // Segundos desde el ultimo cambio de estado, medidos con el reloj de la base
    segundos_desde_cambio: number;
    error: string | null;
    fecha_creacion: string;
}

// Yape que llego a la caja de la isla, con o sin venta
export interface IYapeRecibido {
    pagoId: string;
    monto: number;
    pagador: string | null;
    // Texto: puede empezar con cero. null = la notificacion de Yape no lo trajo
    codigo_seguridad: string | null;
    hora: string;
    estado: 'RECIBIDO' | 'CONCILIADO' | 'HUERFANO' | 'AMBIGUO' | 'REVISION';
    // Numero del comprobante al que PayHub lo asocio; null = sin venta
    venta: string | null;
    // La venta es del usuario que consulta
    propio: boolean;
    segundos_desde_llegada: number;
    segundos_desde_venta: number | null;
}

export interface IRespuestaPagosYape {
    activo: boolean;
    // null = PayHub no entrega la lista de Yapes de la caja: solo se muestran los cobros del usuario
    recibidos: IYapeRecibido[] | null;
    pagos: IPagoYape[];
}
