export const Constants = {
    USUARIO_DEFAULT: 'jcastillo',
    TIPO_COMPROBANTE: {
        FACTURA: '01',
        BOLETA: '03',
        NOTA_CREDITO: '07',
        NOTA_DEBITO: '08',
        GUIA_REMISION_TRANSPORTISTA: '31',
        GUIA_REMISION_REMITENTE: '09',
        NOTA_DESPACHO: '50',
        CALIBRACION: '51',
        NOTA_INTERNA: '52',
    },
    TIPO_DOCUMENTO: {
        RUC: '6',
        // Valor que maneja el formulario para DNI y "clientes varios"
        DNI: '0',
        // Valor del catálogo 06 de SUNAT: es el que guarda la BD y exige el facturador para un DNI
        DNI_SUNAT: '1',
        // Valor del catálogo 06 de SUNAT para RUC (el formulario también lo maneja como '6')
        RUC_SUNAT: '6'
    },
    ETAPA_FACTURACION: {
        CREADO: 'CREATED',
        POR_ENVIAR: 'DISPATCH',
        ENVIADO: 'SENT',
    },
    MEDIDA: {
        GALON: 'GLL',
        UNIDAD: 'UND',
    },
    DATE_TIME_FORMAT: 'YYYY-MM-DD',
    STATE_SQL_TRANSACTION: {
        SUCCESS: '000'
    },
    ESTADOS_ABASTECIMIENTO: {
        ENVIADO: 1,
        PENDIENTE: 0
    },
    ROL: {
        ADMIN_ROLE: 'ADMIN_ROLE',
        USER_ROLE: 'USER_ROLE'
    },
    AMBITO_PRODUCTOS: {
        ISLA: 'VENTA_ISLA',
        ADMINISTRADOR: 'VENTA_TOTAL'
    },
    // El facturador escribe este texto en Comprobantes.errors de una nota de credito que espera
    // a que la boleta afectada sea aceptada por SUNAT. No es un error. Va precedido de un
    // timestamp "[AAAA-MM-DD HH:MM:SS] ", por eso se busca con LIKE '%...%' y no por prefijo.
    NC_ESPERANDO_MARCA: 'ESPERANDO (no es un error):',
    // Boleta anulada al modificarla sin nota de credito (docs/sql/anulaciones-boleta.sql): su errors empieza con
    // este texto. Ya no vale como venta; el facturador la informa a SUNAT con estado 3 desde el dia siguiente.
    BOLETA_ANULADA_MARCA: 'ANULADA (no es un error):',
    // Hasta esta hora de Lima una boleta emitida hoy se puede modificar sin nota de credito (el resumen diario
    // de boletas sale a las 00:10; se deja una hora de margen).
    HORA_LIMITE_ANULACION_BOLETA: '23:10',
    // Meses calendario (hora de Lima) hacia atras en que un administrador puede modificar un comprobante emitido
    MESES_MAX_MODIFICAR_ADMIN: 4,
    // Comprobantes dados de baja a mano (p. ej. los anteriores a la migracion a facturador-api):
    // su errors empieza con este texto. Nunca llegaron a SUNAT y no hay nada que corregir.
    COMPROBANTE_EXCLUIDO_MARCA: 'EXCLUIDO',    
    // Catalogo 09 de SUNAT: motivos de emision de la nota de credito
    MOTIVO_NOTA_CREDITO: {
        ANULACION: { codigo: '01', descripcion: 'ANULACION DE LA OPERACION' },
    },
    CODIGO_PROPOSITO: {
        INTERNA: 'FACTURAS_BOLETAS_NC_INTERNA',
        ADMIN: 'FACTURAS_BOLETAS_NC_ADMIN',
    },
}