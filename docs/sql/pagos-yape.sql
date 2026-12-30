-- PayHub: Yape recibido que el grifero eligio para cada comprobante (barra lateral y pantalla de emision).
-- Idempotente: se puede ejecutar mas de una vez. Base AUXILIAR2 (SQL Server 2012).
USE AUXILIAR2;
GO
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.PagosYape', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.PagosYape (
        id                  INT IDENTITY(1,1) PRIMARY KEY,
        ComprobanteId       INT            NOT NULL,
        UsuarioId           INT            NOT NULL,
        IslaId              INT            NULL,
        numeracion          NVARCHAR(30)   NOT NULL,   -- boleta/factura a la que corresponde el Yape
        monto               DECIMAL(10,2)  NOT NULL,   -- parte pagada con Yape en el comprobante
        monto_a_cobrar      DECIMAL(10,2)  NULL,       -- lo que el cliente debe yapear (PayHub puede sumar centimos)
        cobro_id            NVARCHAR(60)   NULL,       -- id del cobro en PayHub (NULL si no se pudo crear)
        estado              NVARCHAR(15)   NOT NULL,   -- PENDIENTE | CONCILIADO | EXPIRADO | AMBIGUO | ERROR
        pago_id             NVARCHAR(60)   NULL,
        expira_en           DATETIME2(0)   NULL,
        conciliado_en       DATETIME2(0)   NULL,
        pagador             NVARCHAR(80)   NULL,       -- nombre enmascarado que entrega PayHub (ej. Juan P*)
        codigo_operacion    NVARCHAR(40)   NULL,       -- la notificacion de Yape normalmente no lo trae
        pagado_en           DATETIME2(0)   NULL,       -- hora en que el celular de la caja detecto el pago
        error               NVARCHAR(300)  NULL,
        fecha_creacion      DATETIME2(0)   NOT NULL CONSTRAINT DF_PagosYape_fecha DEFAULT (SYSDATETIME()),
        fecha_actualizacion DATETIME2(0)   NULL
    );
END
GO

-- Bases donde la tabla ya existia sin los datos del pagador
IF COL_LENGTH('dbo.PagosYape', 'pagador') IS NULL
    ALTER TABLE dbo.PagosYape ADD pagador NVARCHAR(80) NULL;
IF COL_LENGTH('dbo.PagosYape', 'codigo_operacion') IS NULL
    ALTER TABLE dbo.PagosYape ADD codigo_operacion NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.PagosYape', 'pagado_en') IS NULL
    ALTER TABLE dbo.PagosYape ADD pagado_en DATETIME2(0) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PagosYape_Usuario_Estado' AND object_id = OBJECT_ID('dbo.PagosYape'))
    CREATE INDEX IX_PagosYape_Usuario_Estado ON dbo.PagosYape (UsuarioId, estado, fecha_creacion DESC);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_PagosYape_Comprobante' AND object_id = OBJECT_ID('dbo.PagosYape'))
    CREATE UNIQUE INDEX UQ_PagosYape_Comprobante ON dbo.PagosYape (ComprobanteId);
GO

-- Caja de PayHub de cada isla: el codigo que muestra el celular de la isla en PayHub Go (RUC-punto de venta).
-- Vacio = la isla no usa PayHub: no ve la barra ni crea cobros.
IF COL_LENGTH('dbo.Islas', 'codigo_payhub') IS NULL
    ALTER TABLE dbo.Islas ADD codigo_payhub NVARCHAR(60) NULL;
GO

-- Asignar la caja de cada isla (ejemplo):
-- UPDATE dbo.Islas SET codigo_payhub = '20123456789-L01-CAJA01' WHERE nombre = 'ISLA1';

-- Verificacion
SELECT COUNT(*) AS filas FROM dbo.PagosYape;
SELECT id, nombre, ip, codigo_payhub FROM dbo.Islas ORDER BY id;
