// Tipos de comprobante que se le pueden emitir a un cliente (docs/sql/tipos-comprobante-cliente.sql).
// Se guardan en Receptores.tipos_comprobante como codigos separados por coma; NULL = todos permitidos.
// Sin imports: lo usan la pantalla, el servidor y las pruebas.
export const TIPOS_COMPROBANTE_CLIENTE = [
    { tipo: '03', label: 'Boleta' },
    { tipo: '01', label: 'Factura' },
    { tipo: '50', label: 'Nota despacho' },
    { tipo: '51', label: 'Serafín' },
];

const esTipoConfigurable = (tipo: string): boolean => TIPOS_COMPROBANTE_CLIENTE.some(t => t.tipo === tipo);

// Con RUC solo se emite factura o nota de despacho; con DNI, boleta o serafin (las mismas reglas de la venta).
// Mientras el documento no este completo se consideran todos.
export const tiposSegunDocumento = (documento: string): string[] => {
    const numero = (documento ?? '').trim();
    if (/^\d{11}$/.test(numero)) return ['01', '50'];
    if (/^\d{8}$/.test(numero)) return ['03', '51'];
    return TIPOS_COMPROBANTE_CLIENTE.map(t => t.tipo);
};

// Valor de la columna -> lista de tipos, o null si no hay limite
export const leerTiposPermitidos = (valor: string | null | undefined): string[] | null => {
    const tipos = (valor ?? '').split(',').map(t => t.trim()).filter(esTipoConfigurable);
    return tipos.length > 0 ? tipos : null;
};

// Lista marcada en Clientes -> valor de la columna. Todos marcados = null (sin limite).
// Ninguno marcado devuelve '' para que quien guarda lo rechace.
export const guardarTiposPermitidos = (marcados: string[] | null, documento: string): string | null => {
    if (!marcados) return null;
    const aplicables = tiposSegunDocumento(documento);
    const elegidos = aplicables.filter(t => marcados.includes(t));
    return elegidos.length === aplicables.length ? null : elegidos.join(',');
};

// Los tipos que no se configuran (p. ej. la nota de credito) nunca se limitan
export const tipoPermitido = (permitidos: string[] | null, tipo: string): boolean =>
    !permitidos || !esTipoConfigurable(tipo) || permitidos.includes(tipo);

export const nombresTipos = (tipos: string[]): string =>
    TIPOS_COMPROBANTE_CLIENTE.filter(t => tipos.includes(t.tipo)).map(t => t.label).join(', ');

export const mensajeTipoNoPermitido = (permitidos: string[]): string =>
    `A este cliente solo se le puede emitir: ${nombresTipos(permitidos)}. El administrador lo cambia en Clientes.`;

// Tipo que corresponde al documento escrito. La nota de despacho y el serafin elegidos a mano no se pisan, y con el
// documento vacio se conserva el tipo elegido.
export const tipoPorDocumento = (documento: string, tipoActual: string): string => {
    if (tipoActual === '50' || tipoActual === '51' || documento.length === 0) return tipoActual;
    if (documento.length === 11) return '01';
    return documento.length === 8 || documento === '0' ? '03' : '';
};

// Lee el limite sin fallar si la estacion aun no tiene la columna (sp_executesql: la consulta solo se compila si existe).
// Si hubiera clientes repetidos con el mismo documento, manda el que tiene limite.
export const SQL_TIPOS_PERMITIDOS = `
    IF COL_LENGTH('dbo.Receptores', 'tipos_comprobante') IS NULL
        SELECT CAST(NULL AS NVARCHAR(50)) AS tipos;
    ELSE
        EXEC sp_executesql N'SELECT TOP 1 tipos_comprobante AS tipos FROM dbo.Receptores
                             WHERE numero_documento = @doc AND tipos_comprobante IS NOT NULL ORDER BY id DESC',
                           N'@doc NVARCHAR(255)', @doc = @documento;`;
