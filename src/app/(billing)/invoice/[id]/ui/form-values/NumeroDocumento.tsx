"use client"
import React, { useEffect, useRef, useState } from 'react'
import { consultarContribuyente, getReceptorByDocumento } from '@/actions';
import { useOrderAbastecimientoStore } from "@/store";
import { IBillingForm } from '@/interfaces/billing.interface';
import { Constants, notify } from '@/utils';
import { armarDireccion, mensajeSinDatos, situacionSunat, SituacionSunat } from '@/utils/contribuyente';
import { IoPricetag } from 'react-icons/io5';
import { esClientesVarios, RAZON_SOCIAL_CLIENTES_VARIOS } from '@/utils/clientes-varios';

interface Props {
    formValues: IBillingForm;
    setFormValues: (values: IBillingForm) => void;
    // En la pantalla de corrección los campos no se bloquean al cargar un cliente (ese bloqueo es de la venta)
    sinBloqueo?: boolean;
}

export const NumeroDocumento = ({ formValues, setFormValues, sinBloqueo = false }: Props) => {
    
    const applyDiscountIfExists = useOrderAbastecimientoStore((state) => state.applyDiscountIfExists);
    const lockBilling = useOrderAbastecimientoStore((state) => state.lockBilling);
    const isBillingBlocked = useOrderAbastecimientoStore((state) => state.isBillingBlocked);

    // Badge e input verde derivados del store: única fuente de verdad, se apaga solo al revertir descuentos
    const hasDiscount = useOrderAbastecimientoStore((state) => state.items.some(item => item.descuento_aplicado));
    const removeDiscounts = useOrderAbastecimientoStore((state) => state.removeDiscounts);
    const unlockBilling = useOrderAbastecimientoStore((state) => state.unlockBilling);
    // Con notas de despacho consolidadas los datos del cliente vienen de las notas y no se pueden cambiar
    const hayNotas = useOrderAbastecimientoStore((state) => state.notas.length > 0);

    // La consulta a SUNAT puede tardar unos segundos: el resultado se aplica sobre los valores actuales, no sobre los de antes
    const formActual = useRef(formValues);
    formActual.current = formValues;
    const [consultando, setConsultando] = useState(false);
    const [situacion, setSituacion] = useState<(SituacionSunat & { documento: string }) | null>(null);

    // Busca en SUNAT un documento que no está entre los clientes. Devuelve false si no se debe seguir con ese documento.
    const cargarDesdeSunat = async (documento: string): Promise<boolean> => {
        setSituacion(null);
        setConsultando(true);
        setFormValues({ ...formActual.current, razonSocial: '', direccion: '' });
        const resultado = await consultarContribuyente(documento)
            .catch(() => ({ tipo: 'no-disponible' as const }))
            .finally(() => setConsultando(false));
        // Mientras se consultaba se cambió de cliente: el resultado ya no corresponde
        if (formActual.current.numeroDocumento !== documento) return false;

        if (resultado.tipo === 'numero-invalido') {
            notify({message: mensajeSinDatos(resultado.tipo, documento), type:'error'});
            return false;
        }
        if (resultado.tipo === 'encontrado') {
            const { contribuyente } = resultado;
            const datosSunat = situacionSunat(contribuyente);
            setSituacion({ ...datosSunat, documento });
            if (contribuyente.razonSocial) {
                // La mayoría de las personas naturales no trae dirección: se carga el nombre igual
                notify({message: "Cargando datos de SUNAT", type:'success'});
                setFormValues({ ...formActual.current, razonSocial: contribuyente.razonSocial, direccion: armarDireccion(contribuyente.direccion), nombreManualPara: undefined });
                return true;
            }
        }
        const motivo = mensajeSinDatos(resultado.tipo === 'encontrado' ? 'no-encontrado' : resultado.tipo, documento);
        notify({message: `${motivo}. Escriba el nombre a mano`, type:'error'});
        setFormValues({ ...formActual.current, placa: '', nombreManualPara: documento });
        return true;
    };

    // Salida del bloqueo para quien cargo un cliente por error: revierte los descuentos del cliente anterior y libera los campos.
    // El descuento del cliente nuevo solo se aplica al buscarlo (Enter), asi que no se puede conservar el del anterior.
    const handleCambiarCliente = () => {
        removeDiscounts();
        unlockBilling();
        setFormValues({ ...formValues, numeroDocumento: '', razonSocial: '', direccion: '', placa: '' });
    };

    const handleChangeNumeroDocumento = (event: React.ChangeEvent<HTMLInputElement>) => {
        setFormValues({ ...formValues, numeroDocumento: event.target.value });
    };
    const handleKeyNumeroDocumento = async (event: { key: string; preventDefault: () => void; }) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            if (consultando) return;
            if(formValues.tipoDocumento){
                const receptor = await getReceptorByDocumento(formValues.numeroDocumento);
                if(receptor){
                    notify({message: "Cargando datos del cliente", type:'success'})
                    setFormValues({ ...formValues, razonSocial: receptor.razon_social, direccion: receptor.direccion, placa: receptor.placa });
                }else if(!esClientesVarios(formValues.numeroDocumento)){
                    if(!await cargarDesdeSunat(formValues.numeroDocumento)) return;
                }
                // El serafín (calibración) no jala descuentos ni bloquea el campo: se permite cambiar de cliente
                const esSerafin = formValues.tipoComprobante === Constants.TIPO_COMPROBANTE.CALIBRACION;
                if (!esSerafin) {
                    const { status } = await applyDiscountIfExists(formValues.numeroDocumento);
                    if(status){
                        notify({message: "Descuento aplicado", type:'success'});
                    }
                    lockBilling();
                }

            }else{
                notify({message: "Número de documento no válido", type:'error'})
                setFormValues({ ...formValues, razonSocial: '', direccion: '', placa: '' });
            }

        }
    };
    useEffect(() => {
        const { numeroDocumento, tipoComprobante: tipoActual } = formValues;
        // La selección manual de Nota de despacho / Serafín (calibración) no se pisa al tipear el documento.
        // Con el campo vacío tampoco se pisa: los botones Boleta/Factura limpian el documento y su selección debe mantenerse.
        const esSeleccionManual = tipoActual === Constants.TIPO_COMPROBANTE.NOTA_DESPACHO || tipoActual === Constants.TIPO_COMPROBANTE.CALIBRACION;
        const tipoComprobante = (esSeleccionManual || numeroDocumento.length === 0) ? tipoActual : (numeroDocumento.length === 11 ? Constants.TIPO_COMPROBANTE.FACTURA : (  (numeroDocumento.length === 8 || numeroDocumento === "0") ? Constants.TIPO_COMPROBANTE.BOLETA : ''));
        const tipoDocumento = numeroDocumento.length === 11 ? Constants.TIPO_DOCUMENTO.RUC : (  (numeroDocumento.length === 8 || numeroDocumento === "0") ? Constants.TIPO_DOCUMENTO.DNI : '');
        // Clientes varios (documento 0): nombre fijo y sin dirección. La placa se puede escribir, pero solo queda
        // en el comprobante (no se asocia al cliente). Al salir de ese documento se limpia el nombre fijo.
        if (esClientesVarios(numeroDocumento)) {
            setFormValues({ ...formValues, tipoComprobante, tipoDocumento, razonSocial: RAZON_SOCIAL_CLIENTES_VARIOS, direccion: '' });
        } else if (formValues.razonSocial === RAZON_SOCIAL_CLIENTES_VARIOS) {
            setFormValues({ ...formValues, tipoComprobante, tipoDocumento, razonSocial: '' });
        } else {
            setFormValues({ ...formValues, tipoComprobante, tipoDocumento });
        }
    }, [formValues.numeroDocumento])
    
    const labelDocumento = formValues.tipoDocumento === Constants.TIPO_DOCUMENTO.RUC ? 'RUC' : formValues.tipoDocumento === Constants.TIPO_DOCUMENTO.DNI ? 'DNI' : 'Número documento';
    // Aviso dentro del recuadro (placeholder) según el tipo de comprobante elegido
    const hintDocumento = (formValues.tipoComprobante === Constants.TIPO_COMPROBANTE.BOLETA || formValues.tipoComprobante === Constants.TIPO_COMPROBANTE.CALIBRACION)
        ? 'Ingrese 8 dígitos'
        : (formValues.tipoComprobante === Constants.TIPO_COMPROBANTE.FACTURA || formValues.tipoComprobante === Constants.TIPO_COMPROBANTE.NOTA_DESPACHO)
            ? 'Ingrese 11 dígitos'
            : '';

    return (
        <div className='col-span-1'>
            <label htmlFor="numeroDocumento">{labelDocumento}</label>
            <input
                className={`px-5 py-2 border rounded w-full transition-all outline-none ${
                    hasDiscount 
                    ? 'border-teal-500 bg-teal-50 ring-2 ring-teal-200 shadow-inner' 
                    : 'border-gray-300 bg-gray-200 focus:bg-white'
                }`}
                type="text"
                name="numeroDocumento"
                maxLength={ 11 }
                placeholder={ hintDocumento }
                value={ formValues.numeroDocumento }
                onChange={ handleChangeNumeroDocumento }
                onKeyDown={ handleKeyNumeroDocumento }
                autoComplete="off"
                disabled={(isBillingBlocked && !sinBloqueo) || consultando}
            />
            {consultando && (
                <p role="status" className="text-[11px] text-gray-500 mt-1">Consultando SUNAT...</p>
            )}
            {situacion && situacion.documento === formValues.numeroDocumento && (
                <p role="status" className={`text-[11px] mt-1 font-semibold ${situacion.alerta ? 'text-amber-700' : 'text-gray-500'}`}>
                    {situacion.alerta ? '⚠️ ' : ''}{situacion.texto}
                </p>
            )}
            {isBillingBlocked && !sinBloqueo && !hayNotas && (
                <button
                    type="button"
                    onClick={handleCambiarCliente}
                    className="mt-1 text-[11px] font-bold text-blue-700 underline hover:text-blue-900"
                >
                    Cambiar cliente{hasDiscount ? ' (se quita el descuento)' : ''}
                </button>
            )}
            {esClientesVarios(formValues.numeroDocumento) && (
                <p className="text-[11px] text-gray-500 mt-1">Clientes varios: nombre y dirección fijos. La placa queda solo en el comprobante, no se asocia al cliente.</p>
            )}
            {hasDiscount && (
                <div className="flex items-center animate-bounce">
                    <span className="flex h-2 w-2 mr-1">
                        <span className="animate-ping absolute inline-flex h-2 w-2 rounded-full bg-teal-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-500"></span>
                    </span>
                    <span className="text-[10px] font-bold text-teal-600 bg-teal-50 px-2 py-0.5 rounded border border-teal-200 flex items-center shadow-sm">
                        <IoPricetag className="mr-1" /> DESCUENTO APLICADO
                    </span>
                </div>
            )}            
        </div>
    )
}
