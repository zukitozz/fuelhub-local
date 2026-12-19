/* =====================================================================
   spReceptorCrear: placa de hasta 10 caracteres y normalizada - base AUXILIAR2
   Igual en las 4 estaciones (verificado 19/12/2026). Correr en cada una.

   Antes: @placa NVARCHAR(6) cortaba "ABC-123" a "ABC-12" y esa placa incompleta quedaba
   en Placas y Receptores. Ahora:
     - @placa NVARCHAR(20): ya no corta.
     - Quita guion, espacios y '_' y pasa a mayusculas (igual que la app, src/utils/placa.ts).
     - No inserta una placa vacia en Placas.
   El resto del comportamiento no cambia. Reversa al final.
   ===================================================================== */
USE AUXILIAR2;
GO
ALTER PROCEDURE [dbo].[spReceptorCrear]
@numero NVARCHAR(11),
@razon NVARCHAR(250),
@direccion NVARCHAR(250),
@correo NVARCHAR(250),
@placa NVARCHAR(20),
@usuario INT,
@resultado INT OUTPUT
AS
BEGIN
	DECLARE @resultReceptorPlaca int
	DECLARE @tipoDocumento int = 0;
	SET @placa = UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(@placa, ''))), '-', ''), ' ', ''), '_', ''));
	SELECT @resultado = id from Receptores where numero_documento = @numero;
	IF @resultado is null
	BEGIN
		IF LEN(@numero) = 11
		BEGIN
			SET @tipoDocumento = 6;
		END
		INSERT INTO Receptores(numero_documento, tipo_documento, razon_social, direccion, correo, placa) values(@numero, @tipoDocumento, @razon, @direccion, @correo, @placa)
		SELECT @resultado = SCOPE_IDENTITY();
	END
	ELSE
	BEGIN
		UPDATE Receptores set placa = @placa where id = @resultado;
	END

	IF @placa <> ''
	INSERT  Placas (fecha_creacion, placa, ReceptorId, UsuarioId)
	SELECT  GETDATE(), @placa, @resultado, @usuario
	WHERE   NOT EXISTS
			(   SELECT  1
				FROM    Placas
				WHERE   placa = @placa
			);
END
GO

/* REVERSA (definicion anterior)
ALTER PROCEDURE [dbo].[spReceptorCrear]
@numero NVARCHAR(11),
@razon NVARCHAR(250),
@direccion NVARCHAR(250),
@correo NVARCHAR(250),
@placa NVARCHAR(6),
@usuario INT,
@resultado INT OUTPUT
AS
BEGIN
	DECLARE @resultReceptorPlaca int
	DECLARE @tipoDocumento int = 0;
	SELECT @resultado = id from Receptores where numero_documento = @numero;
	IF @resultado is null
	BEGIN
		IF LEN(@numero) = 11
		BEGIN
			SET @tipoDocumento = 6;
		END
		INSERT INTO Receptores(numero_documento, tipo_documento, razon_social, direccion, correo, placa) values(@numero, @tipoDocumento, @razon, @direccion, @correo, @placa)
		SELECT @resultado = SCOPE_IDENTITY();
	END
	ELSE
	BEGIN
		UPDATE Receptores set placa = @placa where id = @resultado;
	END

	INSERT  Placas (fecha_creacion, placa, ReceptorId, UsuarioId) 
	SELECT  GETDATE(), @placa, @resultado, @usuario
	WHERE   NOT EXISTS 
			(   SELECT  1
				FROM    Placas 
				WHERE   placa = @placa
			);
END
*/
