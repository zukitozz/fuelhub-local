// Reemision de facturas que SUNAT no acepto: la original se marca y se emite una nueva con los mismos datos.
export type MotivoReemision = 'RECHAZADA_FUERA_DE_FECHA' | 'NO_ENVIADA_EN_PLAZO';

export const MOTIVOS_REEMISION: Record<MotivoReemision, string> = {
    RECHAZADA_FUERA_DE_FECHA: 'Rechazada por SUNAT: presentación fuera de fecha',
    NO_ENVIADA_EN_PLAZO: 'No enviada a SUNAT dentro del plazo',
};

// Una fila de la vista previa: lo que hay hoy en la base para una numeracion de la lista
export interface IReemisionPrevia {
    numeracion: string;
    ComprobanteId: number | null;
    fecha_emision: string | null;
    numero_documento: string | null;
    razon_social: string | null;
    total: number | null;
    enviado: boolean | null;
    errors: string | null;
    url: string | null;
    // Si ya tiene reemision registrada (PENDIENTE = quedo a medias y se puede retomar)
    reemision_estado: 'PENDIENTE' | 'EMITIDA' | null;
    nuevo_numeracion: string | null;
    // Se puede reemitir (o retomar). Si es false, motivo_bloqueo dice por que
    elegible: boolean;
    motivo_bloqueo: string | null;
    // Avisos que no bloquean (p. ej. tiene url: revisar que de verdad no este aceptada)
    aviso: string | null;
}

export interface IRespuestaReemision {
    status: boolean;
    message: string;
    nuevo_numeracion?: string;
}
