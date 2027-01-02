// Cuando se puede corregir/modificar un comprobante segun como va su envio. Sin imports: lo usan el historico
// (pantalla), el servidor y las pruebas.
export interface IEstadoEnvio {
    enviado?: unknown;
    errors?: string | null;
    // Boleta de hoy, antes de HORA_LIMITE_ANULACION_BOLETA y con la tabla AnulacionesBoleta en la estacion
    anulableSinNotaCredito: boolean;
}

// Algunas filas antiguas guardaron el texto 'null'
const conError = (errors?: string | null): boolean => !!errors && errors !== 'null';

// Un comprobante con error nunca se corrige. Los demas se corrigen cuando ya fueron aceptados, salvo la boleta que se
// anula sin nota de credito: esa no necesita esperar el envio, porque a SUNAT recien llega con el resumen de las
// 00:10 (estado 1) y desde el dia siguiente se informa anulada (estado 3). El facturador la sube igual aunque ya
// este anulada, asi el correlativo no queda libre. Con nota de credito si hay que esperar.
export const permiteCorregir = ({ enviado, errors, anulableSinNotaCredito }: IEstadoEnvio): boolean =>
    !conError(errors) && (!!enviado || anulableSinNotaCredito);
