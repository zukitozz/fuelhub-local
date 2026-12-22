-- Codigo de producto SUNAT (UNSPSC, 8 digitos) por producto.
-- Se guarda en Productos.codigo_sunat y se copia a Items.codigo_sunat al emitir cada comprobante,
-- para que el facturador lo envie en cac:CommodityClassification/cbc:ItemClassificationCode.
-- Ejecutar UNA vez en la base AUXILIAR2 de CADA estacion, ANTES de desplegar el codigo nuevo
-- (el front lee y escribe estas columnas). Es seguro repetirlo. Compatible con SQL Server 2012.
--
-- Codigos UNSPSC de combustibles:
--   15101505  Combustible diesel (Diesel B5, Diesel S50, etc.)
--   15101506  Gasolina (Gasoholes, G PREMIUM, G REGULAR)
--   15111510  Gas licuado de petroleo (GLP)
-- Productos de market: cada uno tiene su propio codigo; se llena desde Administracion > Productos.

USE AUXILIAR2;
GO

IF COL_LENGTH('dbo.Productos', 'codigo_sunat') IS NULL
    ALTER TABLE dbo.Productos ADD codigo_sunat NVARCHAR(8) NULL;
GO

IF COL_LENGTH('dbo.Items', 'codigo_sunat') IS NULL
    ALTER TABLE dbo.Items ADD codigo_sunat NVARCHAR(8) NULL;
GO

-- Diesel
UPDATE dbo.Productos SET codigo_sunat = '15101505'
WHERE codigo_sunat IS NULL AND (nombre LIKE '%DIESEL%' OR nombre LIKE '%DB5%');

-- Gasohol / gasolina, incluye PREMIUM y REGULAR
UPDATE dbo.Productos SET codigo_sunat = '15101506'
WHERE codigo_sunat IS NULL AND (nombre LIKE '%GASOHOL%' OR nombre LIKE '%GASOLINA%'
   OR nombre LIKE 'G PREMIUM%' OR nombre LIKE 'G REGULAR%');

-- GLP
UPDATE dbo.Productos SET codigo_sunat = '15111510'
WHERE codigo_sunat IS NULL AND (nombre LIKE '%GLP%' OR nombre LIKE '%GAS LICUADO%');
GO

SELECT id, codigo, nombre, codigo_sunat FROM dbo.Productos WHERE estado = 1 ORDER BY codigo_sunat, nombre;
GO
