// Datos y textos de un contribuyente de SUNAT. Este archivo si se puede usar en pantallas: no tiene la API key
// ni llama a la API (eso esta en consulta-ruc.ts, solo servidor).
export interface DireccionContribuyente {
    tipoVia: string | null;
    nombreVia: string | null;
    codigoZona: string | null;
    tipoZona: string | null;
    numero: string | null;
    interior: string | null;
    lote: string | null;
    departamento: string | null;
    manzana: string | null;
    kilometro: string | null;
}

export interface Contribuyente {
    // RUC encontrado: si se consulto un DNI, no es el DNI
    ruc: string;
    razonSocial: string | null;
    // Textos de SUNAT, a veces recortados: no son una lista cerrada
    estado: string | null;
    condicion: string | null;
    ubigeo: string | null;
    direccion: DireccionContribuyente;
    enPadron: boolean;
    fueraDePadronDesde: string | null;
    actualizadoEn: string;
}

export type ResultadoConsulta =
    | { tipo: 'encontrado'; contribuyente: Contribuyente }
    | { tipo: 'no-encontrado' }
    | { tipo: 'numero-invalido' }
    | { tipo: 'no-disponible' };

// SUNAT rellena las partes vacias con guiones
const parte = (valor: string | null | undefined, prefijo = ''): string => {
    const texto = (valor ?? '').trim();
    return !texto || /^-+$/.test(texto) ? '' : `${prefijo}${texto}`;
};

// En los datos de SUNAT codigoZona trae el tipo de zona (URB.) y tipoZona su nombre
export const armarDireccion = (d: DireccionContribuyente | null | undefined): string => d ? [
    parte(d.tipoVia),
    parte(d.nombreVia),
    parte(d.numero, 'NRO. '),
    parte(d.departamento, 'DPTO. '),
    parte(d.interior, 'INT. '),
    parte(d.manzana, 'MZA. '),
    parte(d.lote, 'LOTE '),
    parte(d.kilometro, 'KM. '),
    parte(d.codigoZona),
    parte(d.tipoZona),
].filter(Boolean).join(' ') : '';

export interface SituacionSunat {
    texto: string;
    // true si no es un contribuyente activo y habido: se avisa, pero no se impide la venta
    alerta: boolean;
}

export const situacionSunat = ({ estado, condicion, enPadron }: Contribuyente): SituacionSunat => ({
    texto: `SUNAT: ${estado ?? 'sin estado'} / ${condicion ?? 'sin condición'}${enPadron ? '' : ' (ya no figura en el padrón)'}`,
    alerta: estado !== 'ACTIVO' || condicion !== 'HABIDO' || !enPadron,
});

// Mensaje cuando la consulta no trajo datos. Una falla del servicio nunca se muestra como "no existe".
export const mensajeSinDatos = (tipo: 'no-encontrado' | 'numero-invalido' | 'no-disponible', documento: string): string => {
    const esDni = documento.trim().length === 8;
    if (tipo === 'numero-invalido') return 'El RUC o DNI no es válido, revise los dígitos';
    if (tipo === 'no-encontrado') return esDni ? 'No encontramos un RUC para este DNI' : 'No encontramos este RUC en el padrón de SUNAT';
    return 'La consulta a SUNAT no está disponible en este momento';
};
