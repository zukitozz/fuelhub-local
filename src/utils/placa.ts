// Placas peruanas: se guardan sin guion ni espacios y en mayusculas (ABC123, A1B234, 1234AB).
// Formatos aceptados:
//  - Vehiculos: letra + 2 letras/digitos + 3 digitos (ABC123, A1B234; tambien las antiguas AB1234)
//  - Motos: 4 digitos + 2 letras (1234AB) o 5 digitos + letra (12345A)
// Palabras como BALON, GALON o MINICARGADOR no son placas y no se aceptan.
// El mismo criterio usa docs/sql/placas-limpieza.sql para limpiar las ya guardadas.

export const PLACA_LONGITUD_MAXIMA = 6;

const PATRONES_PLACA = [
    /^[A-Z][A-Z0-9]{2}[0-9]{3}$/,
    /^[0-9]{4}[A-Z]{2}$/,
    /^[0-9]{5}[A-Z]$/,
];

export const MENSAJE_PLACA_INVALIDA = 'La placa debe tener formato de placa peruana (p. ej. ABC123 o A1B234), sin guiones ni palabras';

/** Quita guiones, espacios y otros separadores y pasa a mayusculas: "abc-123" -> "ABC123". */
export const normalizarPlaca = (valor: string | null | undefined): string =>
    String(valor ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** true si la placa (ya normalizada o no) tiene formato de placa peruana. */
export const esPlacaValida = (valor: string | null | undefined): boolean => {
    const placa = normalizarPlaca(valor);
    return PATRONES_PLACA.some(patron => patron.test(placa));
};

/** La placa es opcional: vacia es valida; si se escribe algo, debe tener formato de placa. */
export const esPlacaOpcionalValida = (valor: string | null | undefined): boolean =>
    normalizarPlaca(valor) === '' || esPlacaValida(valor);

/** Solo para mostrar: agrega el guion ("ABC123" -> "ABC-123", "1234AB" -> "1234-AB", "12345A" -> "12345-A"). Se guarda sin guion. */
export const formatearPlaca = (valor: string | null | undefined): string => {
    const placa = normalizarPlaca(valor);
    const corte = /^[0-9]{5}/.test(placa) ? 5 : /^[0-9]{4}/.test(placa) ? 4 : 3;
    return placa.length > corte ? `${placa.slice(0, corte)}-${placa.slice(corte)}` : placa;
};
