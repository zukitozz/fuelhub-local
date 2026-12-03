"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { editarNotaDespacho } from "@/actions/correcciones";
import { notify } from "@/utils";
import { useOrderAbastecimientoStore } from "@/store";
import { IBillingForm } from "@/interfaces";
import { NumeroDocumento, Placa, RazonSocial, Direccion } from "@/app/(billing)/invoice/[id]/ui/form-values";

interface Props {
    notaId: number;
    numeracion: string;
    inicial: IBillingForm;
}

// El administrador pasa la nota de despacho a otro cliente (RUC) y/o cambia su placa. El tipo de comprobante no se puede cambiar.
export const NotaDespachoEditForm = ({ notaId, numeracion, inicial }: Props) => {
    const router = useRouter();
    const [formValues, setFormValues] = useState<IBillingForm>(inicial);
    const [isProcessing, setIsProcessing] = useState(false);
    const [guardado, setGuardado] = useState(false);
    // El estado no frena un doble clic rapido; el ref si es sincronico
    const enProceso = useRef(false);

    // Los campos reutilizados de la venta guardan un bloqueo en el navegador al cargar un cliente (ese bloqueo es de la venta):
    // aqui no aplica, se libera al entrar y al salir para no dejarlo arrastrado a otra pantalla (igual que en Modificar).
    const unlockBilling = useOrderAbastecimientoStore((state) => state.unlockBilling);
    useEffect(() => {
        unlockBilling();
        return () => unlockBilling();
    }, [unlockBilling]);

    const { numeroDocumento, razonSocial, direccion, placa } = formValues;
    const botonBloqueado = isProcessing || guardado;

    const validar = () => {
        if (!/^\d{11}$/.test(numeroDocumento)) {
            notify({ message: 'La nota de despacho se emite solo con RUC (11 dígitos)', type: 'error' });
            return false;
        }
        if (!razonSocial || razonSocial.trim() === '0') {
            notify({ message: 'Ingresa la razón social', type: 'error' });
            return false;
        }
        return true;
    };

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (enProceso.current || guardado || !validar()) return;
        enProceso.current = true;
        setIsProcessing(true);
        try {
            const { status, message } = await editarNotaDespacho({
                id: notaId,
                numero_documento: numeroDocumento,
                razon_social: razonSocial,
                direccion,
                placa,
            });
            notify({ message, type: status ? 'success' : 'error' });
            if (status) {
                setGuardado(true);
                router.push('/historic');
            }
        } finally {
            enProceso.current = false;
            setIsProcessing(false);
        }
    };

    let textoBoton = 'Guardar cambios';
    if (isProcessing) textoBoton = 'Guardando...';
    else if (guardado) textoBoton = 'Nota de despacho actualizada';

    return (
        <>
            <h2 className="text-2xl mb-2 font-bold text-slate-800">Modificar {numeracion}</h2>
            <p className="text-sm text-gray-600 mb-4">
                Cambia el cliente de la nota (busca por RUC o razón social y pulsa Enter) y/o la placa. Los productos, el monto y el tipo de comprobante no cambian.
                Solo se puede modificar mientras la nota no esté facturada.
            </p>
            <form onSubmit={handleSubmit} autoComplete="off" className="flex flex-col">
                <div className="grid grid-cols-2 gap-3">
                    <NumeroDocumento formValues={formValues} setFormValues={setFormValues} sinBloqueo />
                    <Placa formValues={formValues} setFormValues={setFormValues} sinBloqueo />
                    <RazonSocial formValues={formValues} setFormValues={setFormValues} sinBloqueo />
                    <Direccion formValues={formValues} setFormValues={setFormValues} />
                    <div className="col-span-2">
                        <button
                            className={`${botonBloqueado ? "btn-disabled" : "btn-primary"} px-5 py-2 mt-3 w-full`}
                            disabled={botonBloqueado}
                            type="submit">
                            {textoBoton}
                        </button>
                    </div>
                </div>
            </form>
        </>
    );
};
