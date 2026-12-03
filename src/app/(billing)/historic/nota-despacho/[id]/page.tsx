import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth.config";
import { Title } from "@/components";
import { Constants } from "@/utils/constants";
import { currencyFormat, toLocaleOnlyDate } from "@/utils";
import { getHistoricoById } from "@/actions/historicos/get-historicos";
import { IBillingForm } from "@/interfaces";
import { NotaDespachoEditForm } from "./ui/NotaDespachoEditForm";

interface Props {
    params: { id: string };
}

const Aviso = ({ mensaje }: Readonly<{ mensaje: string }>) => (
    <div className="flex justify-center items-center mb-7 px-10 sm:px-0">
        <div className="flex flex-col w-[1000px]">
            <Title title="Modificar nota de despacho" />
            <div className="bg-red-100 border border-red-400 text-red-700 rounded p-5 text-xl">
                {mensaje}
                <Link href="/historic" className="block mt-4 underline">Volver al histórico</Link>
            </div>
        </div>
    </div>
);

// Pantalla del administrador para pasar una nota de despacho pendiente de facturar a otro cliente y/o cambiar su placa.
// No cambia el tipo de comprobante ni los montos.
export default async function ModificarNotaDespachoPage({ params }: Readonly<Props>) {
    const session = await auth();
    if (!session?.user) redirect('/auth/login');
    if (session.user.rol !== Constants.ROL.ADMIN_ROLE) redirect('/historic');

    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) return <Aviso mensaje="Nota de despacho no válida" />;

    const data = await getHistoricoById(id);
    if (!data) return <Aviso mensaje="La nota de despacho no existe" />;
    if (data.tipo_comprobante !== Constants.TIPO_COMPROBANTE.NOTA_DESPACHO) return <Aviso mensaje="Solo se pueden modificar notas de despacho" />;
    if (data.estado_nota_despacho !== null && data.estado_nota_despacho !== undefined) {
        return <Aviso mensaje="Esta nota de despacho ya fue facturada y no se puede modificar" />;
    }

    const inicial: IBillingForm = {
        tipoComprobante: Constants.TIPO_COMPROBANTE.NOTA_DESPACHO,
        tipoDocumento: Constants.TIPO_DOCUMENTO.RUC,
        numeroDocumento: data.Receptor?.numero_documento || '',
        razonSocial: data.Receptor?.razon_social || '',
        direccion: data.Receptor?.direccion || '',
        placa: data.placa || '',
        efectivo: 0,
        tarjeta: 0,
        yape: 0,
        fechaEmision: '',
    };
    const productos = (data.items || []).map(item => item.descripcion).filter(Boolean).join(', ');

    return (
        <div className="flex justify-center items-center mb-72 px-10 sm:px-0">
            <div className="flex flex-col w-[1000px]">
                <Title title="Modificar nota de despacho" />
                <div className="border-4 border-amber-500 rounded-xl shadow-xl overflow-hidden bg-white">
                    <div className="bg-amber-500 text-white font-bold text-center py-2 px-4 tracking-wide">
                        MODO MODIFICACIÓN · Solo cliente y placa. No se puede convertir en boleta ni factura
                    </div>
                    <div className="p-7">
                        <div className="mb-5 grid grid-cols-2 gap-3 text-sm text-gray-700 bg-gray-50 border rounded p-4">
                            <div><span className="font-semibold">Nota:</span> {data.numeracion_comprobante}</div>
                            <div><span className="font-semibold">Fecha:</span> {toLocaleOnlyDate(data.fecha_emision)}</div>
                            <div><span className="font-semibold">Producto:</span> {productos || '-'}</div>
                            <div><span className="font-semibold">Total:</span> {currencyFormat(Number(data.total) || 0)}</div>
                        </div>
                        <NotaDespachoEditForm notaId={id} numeracion={data.numeracion_comprobante} inicial={inicial} />
                    </div>
                </div>
            </div>
        </div>
    );
}
