/* =====================================================================
   Limpieza de placas con formato invalido (tabla Placas) - base AUXILIAR2
   Compatible con SQL Server 2012. Probado en modo lectura en Pachacutec (19/12/2026).

   Placa valida = mismo criterio que src/utils/placa.ts, sin guion ni espacios y en mayusculas:
     ABC123 / A1B234 / AB1234 (vehiculos), 1234AB y 12345A (motos).

   Que hace con cada placa invalida:
     - Solo formato (minusculas, guion, espacio) y queda valida -> se CORRIGE ("abc-123" -> "ABC123").
     - Cortada por el limite de 6 de spReceptorCrear ("AJT-85"): si los comprobantes del
       mismo cliente tienen una unica placa completa que empieza igual ("AJT857"), se CORRIGE a esa.
     - Palabras (BALON, GALON, MINICA...), basura o cortadas sin placa completa conocida -> se BORRA.
     - Si la placa corregida ya existe (de ese u otro cliente) -> se BORRA la duplicada y queda la existente.
     - Las placas del cliente borrado (Receptores.id 383) se borran, salvo CLO886 (pendiente de decidir).
   Reemplaza a pacha_placas_final_19dic.sql (sus 13 placas estan cubiertas aqui).

   Uso: 1) correr hasta "VISTA PREVIA" y revisar.  2) correr todo.  Reversa al final.
   Respaldo: dbo.Placas_limpieza_bk (filas originales de todo lo corregido o borrado).
   ===================================================================== */
USE AUXILIAR2;
GO
SET NOCOUNT ON;

IF OBJECT_ID('tempdb..#n') IS NOT NULL DROP TABLE #n;
IF OBJECT_ID('tempdb..#plan') IS NOT NULL DROP TABLE #plan;

-- 1. Placa normalizada (sin separadores, mayusculas) y si es valida
SELECT p.id, p.placa, p.ReceptorId,
       UPPER(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(p.placa,''),'-',''),' ',''),'_',''),'.',''),',',''),'|','')) COLLATE Latin1_General_BIN AS n,
       CAST(NULL AS bit) AS valida, CAST(NULL AS bit) AS exacta,
       CAST(NULL AS nvarchar(20)) COLLATE Latin1_General_BIN AS candidato,
       CAST(NULL AS nvarchar(20)) COLLATE Latin1_General_BIN AS destino
INTO #n FROM Placas p;

UPDATE #n SET valida = CASE WHEN n LIKE '[A-Z][A-Z0-9][A-Z0-9][0-9][0-9][0-9]'
                              OR n LIKE '[0-9][0-9][0-9][0-9][A-Z][A-Z]'
                              OR n LIKE '[0-9][0-9][0-9][0-9][0-9][A-Z]' THEN 1 ELSE 0 END;
UPDATE #n SET exacta = CASE WHEN valida = 1 AND placa COLLATE Latin1_General_BIN = n THEN 1 ELSE 0 END;

-- 2. Placa completa desde los comprobantes del mismo cliente (solo si hay una unica candidata)
;WITH c AS (
    SELECT i.id, x.fp
    FROM #n i
    CROSS APPLY (SELECT DISTINCT UPPER(REPLACE(REPLACE(REPLACE(cp.placa,'-',''),' ',''),'_','')) COLLATE Latin1_General_BIN AS fp
                 FROM Comprobantes cp WHERE cp.ReceptorId = i.ReceptorId) x
    WHERE i.valida = 0 AND LEN(i.n) >= 4 AND x.fp LIKE i.n + '%'
      AND (x.fp LIKE '[A-Z][A-Z0-9][A-Z0-9][0-9][0-9][0-9]' OR x.fp LIKE '[0-9][0-9][0-9][0-9][A-Z][A-Z]' OR x.fp LIKE '[0-9][0-9][0-9][0-9][0-9][A-Z]')
)
UPDATE i SET candidato = c.fp
FROM #n i JOIN c ON c.id = i.id
WHERE (SELECT COUNT(*) FROM c c2 WHERE c2.id = i.id) = 1;

-- 3. Destino: la placa que debe quedar en esa fila (NULL = borrar)
UPDATE #n SET destino = CASE WHEN valida = 1 THEN n ELSE candidato END;
UPDATE #n SET destino = NULL WHERE ReceptorId = 383 AND n <> 'CLO886';   -- cliente borrado

-- 4. Si dos filas quedan con la misma placa, se queda una (la que ya estaba bien escrita, si no la mas antigua)
;WITH r AS (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY destino ORDER BY exacta DESC, id) AS rn
    FROM #n WHERE destino IS NOT NULL
)
UPDATE i SET destino = NULL FROM #n i JOIN r ON r.id = i.id WHERE r.rn > 1;

SELECT i.id, i.placa, i.ReceptorId, i.destino AS placa_nueva,
       CASE WHEN i.destino IS NULL THEN 'BORRAR' ELSE 'CORREGIR' END AS accion,
       CASE WHEN i.destino IS NULL AND i.ReceptorId = 383 THEN 'cliente borrado'
            WHEN i.destino IS NULL AND (i.valida = 1 OR i.candidato IS NOT NULL) THEN 'duplicada'
            WHEN i.destino IS NULL THEN 'no es placa / cortada sin placa completa'
            WHEN i.valida = 1 THEN 'formato'
            ELSE 'completada desde comprobantes' END AS motivo
INTO #plan
FROM #n i
WHERE NOT (i.exacta = 1 AND i.destino IS NOT NULL);

-- ============================ VISTA PREVIA ============================
SELECT accion, motivo, COUNT(*) AS filas FROM #plan GROUP BY accion, motivo ORDER BY accion, motivo;
SELECT p.*, LEFT(r.razon_social, 40) AS cliente FROM #plan p LEFT JOIN Receptores r ON r.id = p.ReceptorId ORDER BY p.accion, p.placa;
GO
-- ============================ EJECUCION ===============================
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;

    IF OBJECT_ID('dbo.Placas_limpieza_bk') IS NOT NULL
        RAISERROR('Ya existe dbo.Placas_limpieza_bk: la limpieza ya se corrio. Revisar antes de repetir.', 16, 1);

    SELECT p.* INTO dbo.Placas_limpieza_bk FROM Placas p JOIN #plan x ON x.id = p.id;

    UPDATE p SET placa = x.placa_nueva, fecha_actualizacion = SYSDATETIMEOFFSET()
    FROM Placas p JOIN #plan x ON x.id = p.id WHERE x.accion = 'CORREGIR';
    PRINT CONCAT('Placas corregidas: ', @@ROWCOUNT);

    DELETE p FROM Placas p JOIN #plan x ON x.id = p.id WHERE x.accion = 'BORRAR';
    PRINT CONCAT('Placas borradas: ', @@ROWCOUNT);

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    PRINT ERROR_MESSAGE();
END CATCH;
GO

-- Verificacion: no deben quedar placas invalidas (salvo CLO886 del cliente 383, pendiente)
SELECT id, placa, ReceptorId FROM Placas
WHERE placa COLLATE Latin1_General_BIN NOT LIKE '[A-Z][A-Z0-9][A-Z0-9][0-9][0-9][0-9]'
  AND placa COLLATE Latin1_General_BIN NOT LIKE '[0-9][0-9][0-9][0-9][A-Z][A-Z]'
  AND placa COLLATE Latin1_General_BIN NOT LIKE '[0-9][0-9][0-9][0-9][0-9][A-Z]';
GO

/* REVERSA (deja las filas como estaban antes de la limpieza)
SET IDENTITY_INSERT Placas ON;
INSERT INTO Placas (id, fecha_creacion, fecha_actualizacion, placa, ReceptorId, UsuarioId, estado)
SELECT id, fecha_creacion, fecha_actualizacion, placa, ReceptorId, UsuarioId, estado
FROM dbo.Placas_limpieza_bk bk WHERE NOT EXISTS (SELECT 1 FROM Placas p WHERE p.id = bk.id);
SET IDENTITY_INSERT Placas OFF;
UPDATE p SET placa = bk.placa, fecha_actualizacion = bk.fecha_actualizacion
FROM Placas p JOIN dbo.Placas_limpieza_bk bk ON bk.id = p.id;
*/
