// Yape que llego a la caja de la isla
export interface IYapeRecibido {
    pagoId: string;
    monto: number;
    // Nombre de quien yapeo, enmascarado por PayHub (ej. "Juan P*")
    pagador: string | null;
    // Texto: puede empezar con cero. null = la notificacion de Yape no lo trajo
    codigo_seguridad: string | null;
    hora: string;
    estado: 'RECIBIDO' | 'CONCILIADO' | 'HUERFANO' | 'AMBIGUO' | 'REVISION';
    // Numero del comprobante al que se asocio; null = todavia sin comprobante
    venta: string | null;
    // El comprobante lo emitio el usuario que consulta
    propio: boolean;
    segundos_desde_llegada: number;
    segundos_desde_venta: number | null;
}

export interface IRespuestaPagosYape {
    // false = PayHub apagado o isla sin caja
    activo: boolean;
    // null = PayHub no pudo entregar la lista
    recibidos: IYapeRecibido[] | null;
}
