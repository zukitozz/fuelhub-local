'use server';
import { IReceptor } from '@/interfaces';
import { executeQuery } from '@/utils/db';
import sql from 'mssql';
import { auth } from '@/auth.config';
import { Constants } from '@/utils/constants';
import { guardarTiposPermitidos } from '@/utils/tipos-comprobante-cliente';
import { esClientesVarios } from '@/utils/clientes-varios';

// Los valores van dentro de comillas simples en el SQL: se duplican las comillas
// (ej. "D'ONOFRIO") y null/undefined se guardan vacios en vez del texto 'null'.
const texto = (valor?: string | null) => String(valor ?? '').trim().replace(/'/g, "''");

// Credito en soles para notas de despacho: vacio o 0 = sin credito (NULL)
const creditoSql = (valor?: number | string | null) => { const n = Number(valor); return Number.isFinite(n) && n > 0 ? n.toFixed(2) : 'NULL'; };

type Respuesta = { status: boolean, message: string };

// Guarda los tipos de comprobante permitidos del cliente (tipos ya viene validado; null = todos). Devuelve un aviso si no se pudo.
// Va por documento y no por id: si hubiera clientes repetidos, todos quedan con el mismo limite.
async function guardaTipos(db: string, documento: string, tipos: string | null): Promise<string> {
    try {
        const [fila] = await executeQuery<{ existe: number }[]>(db, `SELECT CASE WHEN COL_LENGTH('dbo.Receptores', 'tipos_comprobante') IS NULL THEN 0 ELSE 1 END AS existe`);
        if (!fila?.existe) {
            return tipos === null ? '' : 'no se guardaron los documentos permitidos: falta ejecutar docs/sql/tipos-comprobante-cliente.sql';
        }
        await executeQuery(db, `UPDATE Receptores SET tipos_comprobante = @tipos WHERE numero_documento = @documento`, [
            { name: 'tipos', type: sql.NVarChar, value: tipos },
            { name: 'documento', type: sql.NVarChar, value: documento },
        ]);
        return '';
    } catch (error) {
        console.error("Error guardaTipos:", error);
        return 'no se pudieron guardar los documentos permitidos';
    }
}

export async function saveReceptor(receptor: IReceptor): Promise<Respuesta> {
    const documento = String(receptor.numero_documento ?? '').trim();
    // undefined = pantalla abierta antes de esta version: no trae el dato y no se toca lo guardado
    const conTipos = receptor.tipos_permitidos !== undefined && !esClientesVarios(documento);
    const tipos = guardarTiposPermitidos(receptor.tipos_permitidos ?? null, documento);
    if (conTipos) {
        if (tipos === '') return { status: false, message: 'Marque al menos un documento que se le pueda emitir al cliente' };
        const session = await auth();
        if (session?.user?.rol !== Constants.ROL.ADMIN_ROLE) return { status: false, message: 'Solo un administrador puede modificar clientes' };
    }
    const respuesta = await guardaDatos(receptor);
    if (!respuesta.status || !conTipos) return respuesta;
    const aviso = await guardaTipos(process.env.DB_DATABASE_AUXILIAR||"", documento, tipos);
    return aviso ? { status: false, message: `${respuesta.message}, pero ${aviso}` } : respuesta;
}

async function guardaDatos({ id, numero_documento, tipo_documento, razon_social, direccion, correo, placa, credito_limite }: IReceptor): Promise<Respuesta> {
    const db = process.env.DB_DATABASE_AUXILIAR||"";
    const campos = `numero_documento = '${texto(numero_documento)}', tipo_documento = '${texto(tipo_documento)}', razon_social = '${texto(razon_social)}', direccion = '${texto(direccion)}', correo = '${texto(correo)}', placa = '${texto(placa)}', credito_limite = ${creditoSql(credito_limite)}`;
    try {
        if (id) {
            await executeQuery(db, `UPDATE Receptores set ${campos} where id = ${Number(id)}`);
            return { status: true, message: 'Cliente actualizado' };
        }
        // Al crear, si el documento ya existe no se duplica: un cliente eliminado (inactivo)
        // se reactiva con los datos nuevos y uno activo se rechaza.
        const [existente] = await executeQuery<{ id: number, estado: boolean }[]>(
            db, `SELECT TOP 1 id, estado FROM Receptores WHERE numero_documento = '${texto(numero_documento)}'`
        );
        if (existente?.estado) {
            return { status: false, message: 'Ya existe un cliente con ese número de documento' };
        }
        if (existente) {
            await executeQuery(db, `UPDATE Receptores set ${campos}, estado = 1 where id = ${Number(existente.id)}`);
            return { status: true, message: 'Cliente reactivado' };
        }
        await executeQuery(db, `INSERT into Receptores (numero_documento, tipo_documento, razon_social, direccion, correo, placa, credito_limite) values ('${texto(numero_documento)}', '${texto(tipo_documento)}', '${texto(razon_social)}', '${texto(direccion)}', '${texto(correo)}', '${texto(placa)}', ${creditoSql(credito_limite)})`);
        return { status: true, message: 'Cliente creado' };
    } catch (error) {
        console.error("Error saveReceptor:", error);
        return { status: false, message: 'No se pudo guardar el cliente' };
    }
}

// Eliminado logico: el cliente queda inactivo (estado = 0) y deja de listarse, pero sus
// comprobantes, placas y descuentos lo siguen referenciando sin problema.
export async function deleteReceptor(id: number): Promise<{ status: boolean, message: string }> {
    try {
        await executeQuery(process.env.DB_DATABASE_AUXILIAR||"", `UPDATE Receptores set estado = 0 where id = ${Number(id)}`);
        return { status: true, message: 'Cliente eliminado' };
    } catch (error) {
        console.error("Error deleteReceptor:", error);
        return { status: false, message: 'No se pudo eliminar el cliente' };
    }
}
