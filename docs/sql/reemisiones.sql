-- Reemision de facturas que SUNAT no acepto (rechazadas por "Presentacion fuera de fecha" o nunca
-- enviadas dentro del plazo de 3 dias). Cada fila enlaza la factura original con la nueva.
-- Ejecutar UNA vez en la base AUXILIAR2 de CADA estacion, ANTES de desplegar el codigo nuevo.
-- Es seguro repetirlo: si la tabla ya existe, no hace nada. Compatible con SQL Server 2012.
-- No modifica ninguna tabla existente: la marca de la original se escribe en Comprobantes.errors
-- (columna que ya existe) al reemitir, desde la pantalla Reemisiones.

USE AUXILIAR2;
GO

IF OBJECT_ID('dbo.Reemisiones', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Reemisiones (
        id                   INT IDENTITY(1,1) NOT NULL,

        -- Factura original: conserva numero y montos, solo se marca como rechazada
        ComprobanteId        INT           NOT NULL,
        numeracion_original  NVARCHAR(20)  NOT NULL,

        -- 'RECHAZADA_FUERA_DE_FECHA' o 'NO_ENVIADA_EN_PLAZO'
        motivo               NVARCHAR(30)  NOT NULL,
        detalle              NVARCHAR(300) NULL,      -- texto de SUNAT u observacion

        -- Factura nueva (se llena apenas se emite: permite retomar si falla a la mitad)
        nuevo_id             INT           NULL,
        nuevo_numeracion     NVARCHAR(20)  NULL,

        estado               NVARCHAR(10)  NOT NULL CONSTRAINT DF_Reemisiones_estado DEFAULT 'PENDIENTE',
        AdministradorId      INT           NOT NULL,
        fecha_registro       DATETIME      NOT NULL CONSTRAINT DF_Reemisiones_fecha DEFAULT GETDATE(),
        fecha_emision        DATETIME      NULL,

        CONSTRAINT PK_Reemisiones PRIMARY KEY (id),
        CONSTRAINT CK_Reemisiones_estado CHECK (estado IN ('PENDIENTE', 'EMITIDA')),
        CONSTRAINT CK_Reemisiones_motivo CHECK (motivo IN ('RECHAZADA_FUERA_DE_FECHA', 'NO_ENVIADA_EN_PLAZO'))
    );

    -- Una factura original se reemite una sola vez
    CREATE UNIQUE INDEX UX_Reemisiones_Comprobante ON dbo.Reemisiones (ComprobanteId);
    CREATE INDEX IX_Reemisiones_Nuevo ON dbo.Reemisiones (nuevo_numeracion);
END
GO

-- Comprobacion: debe devolver 0 la primera vez
SELECT COUNT(*) AS reemisiones FROM dbo.Reemisiones;
GO
