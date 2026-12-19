-- Anulacion de boletas al modificarlas, sin nota de credito.
-- Si el administrador modifica (o aprueba la correccion de) una boleta emitida HOY y antes de las 23:10,
-- no se emite nota de credito: la boleta original queda anulada y se registra aqui. Esa noche va con
-- estado 1 en el resumen diario (como cualquier otra boleta) y desde el dia siguiente el facturador
-- (fuelhub-facturador-py, aplicacion/ciclo_anulaciones.py) la manda a facturador-api con anulada=true,
-- que la lleva con estado 3 (anulado) en el resumen siguiente. Asi el correlativo no queda libre.
-- Ejecutar UNA vez en la base AUXILIAR2 de CADA estacion, ANTES de desplegar el codigo nuevo.
-- Es seguro repetirlo: si la tabla ya existe, no hace nada. Compatible con SQL Server 2012.
-- No modifica ninguna tabla existente: la marca de la original se escribe en Comprobantes.errors
-- (columna que ya existe), igual que en Reemisiones. Sin esta tabla, la correccion sigue con nota de credito.

USE AUXILIAR2;
GO

IF OBJECT_ID('dbo.AnulacionesBoleta', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.AnulacionesBoleta (
        id                      INT IDENTITY(1,1) NOT NULL,

        -- Boleta original: conserva numero y montos, solo se marca como anulada
        ComprobanteId           INT           NOT NULL,
        numeracion_comprobante  NVARCHAR(20)  NOT NULL,

        -- Correccion que la anulo y comprobante que la reemplaza
        SolicitudCorreccionId   INT           NULL,
        nuevo_numeracion        NVARCHAR(20)  NULL,

        -- PENDIENTE: falta informarla a facturador-api (se hace desde el dia siguiente)
        -- ENVIADA:   facturador-api la tiene; espera que SUNAT acepte el resumen con estado 3
        -- ACEPTADA:  anulada en SUNAT
        -- RECHAZADA: no se pudo anular (p. ej. plazo vencido): requiere intervencion manual
        estado                  NVARCHAR(10)  NOT NULL CONSTRAINT DF_AnulBoleta_estado DEFAULT 'PENDIENTE',
        detalle                 NVARCHAR(500) NULL,

        AdministradorId         INT           NOT NULL,
        fecha_registro          DATETIME      NOT NULL CONSTRAINT DF_AnulBoleta_fecha DEFAULT GETDATE(),
        fecha_actualizacion     DATETIME      NULL,

        CONSTRAINT PK_AnulacionesBoleta PRIMARY KEY (id),
        CONSTRAINT CK_AnulBoleta_estado CHECK (estado IN ('PENDIENTE', 'ENVIADA', 'ACEPTADA', 'RECHAZADA'))
    );

    -- Una boleta se anula una sola vez
    CREATE UNIQUE INDEX UX_AnulacionesBoleta_Comprobante ON dbo.AnulacionesBoleta (ComprobanteId);
    CREATE INDEX IX_AnulacionesBoleta_Estado ON dbo.AnulacionesBoleta (estado);
END
GO
