-- Tipos de comprobante que se le pueden emitir a cada cliente (Administracion > Clientes).
-- Receptores.tipos_comprobante guarda los codigos permitidos separados por coma, p. ej. '50' = solo nota de despacho.
-- Codigos: 01 factura, 03 boleta, 50 nota de despacho, 51 serafin.
-- NULL = todos permitidos: asi quedan los clientes que ya existen y los nuevos, no hay que llenar nada.
-- Ejecutar UNA vez en la base AUXILIAR2 de CADA estacion. Es seguro repetirlo. Compatible con SQL Server 2012.
-- Si no se ejecuta, la venta sigue igual que siempre (sin limites); solo no se podran guardar limites por cliente.

USE AUXILIAR2;
GO

IF COL_LENGTH('dbo.Receptores', 'tipos_comprobante') IS NULL
    ALTER TABLE dbo.Receptores ADD tipos_comprobante NVARCHAR(50) NULL;
GO
