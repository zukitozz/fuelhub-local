"use client";
import { useEffect, useRef, useState } from "react";
import { boletaRequiereDni, MENSAJE_BOLETA_SIN_DNI } from "@/utils/autoboleteo";
import { cantidadParaFactura } from "@/utils/cantidad-factura";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { getReceptorByDocumento, getSerieActivaRetroactiva, getTiposPermitidos, saveBilling, validatePrevBilling } from "@/actions";
import { useOrderAbastecimientoStore } from "@/store";
import { Constants, initialBillingForm, notify, numbersToLetters } from "@/utils";
import { AvisoCredito, Direccion, FechaEmision, NumeroDocumento, Observacion, Placa, RazonSocial, TipoComprobanteSelector, TipoPago, YapeDeLaVenta } from "./form-values";
import { esPlacaOpcionalValida, MENSAJE_PLACA_INVALIDA, normalizarPlaca } from "@/utils/placa";
import { mensajeTipoNoPermitido, tipoPermitido, tipoPorDocumento } from "@/utils/tipos-comprobante-cliente";
import { useTiposPermitidos } from "@/utils/usar-tipos-permitidos";
import { Comprobante } from "@/model";
import { IBillingForm, IComprobanteAdminItem, IOrderItem, IReceptor } from "@/interfaces";

interface Props {
    total: number;
    subTotal: number;
    totalIgv: number;
    orders: IOrderItem[];
}

export const BillingForm = ({ orders, subTotal, totalIgv, total }: Props) => {
    const router = useRouter();
    const { data: session } = useSession();
    const [isProcessing, setIsProcessing] = useState(false);
    // Yape recibido que el grifero elige para esta venta
    const [yapeId, setYapeId] = useState<string | null>(null);
    
    const removeAllProducts = useOrderAbastecimientoStore((state) => state.removeAllProducts);
    const unlockBilling = useOrderAbastecimientoStore((state) => state.unlockBilling);

    // 1. Consumimos las notas del Store de Zustand
    const notas = useOrderAbastecimientoStore((state) => state.notas);
    const observaciones = useOrderAbastecimientoStore((state) => state.observaciones);
    
    // Determinamos de forma limpia si el formulario debe estar deshabilitado/bloqueado
    const isDisabled = notas.length > 0;

    const [formValues, setFormValues] = useState<IBillingForm>({
        ...initialBillingForm, 
        efectivo: total 
    });

    // El bloqueo de los campos del cliente se guarda en el navegador: si se abandono una venta (o una consolidacion de notas)
    // con un cliente cargado, quedaba activo y la casilla del documento aparecia inactiva en la venta siguiente.
    // Se suelta al abrir una venta nueva SOLO si no hay un descuento aplicado: ese bloqueo existe para que, con el descuento de un
    // cliente ya cargado, no se pueda escribir otro cliente. Con descuento aplicado el bloqueo se mantiene y la unica salida es
    // reiniciar el cliente con el boton del tipo de comprobante, que revierte los descuentos (ver TipoComprobanteSelector).
    const hayDescuentoAplicado = useOrderAbastecimientoStore((state) => state.items.some(item => item.descuento_aplicado));
    useEffect(() => {
        if (notas.length === 0 && !hayDescuentoAplicado) unlockBilling();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 2. EFECTO PROFESIONAL: Escucha cambios en 'total' y en 'notas' de forma unificada
    useEffect(() => {
        if (notas.length > 0) {
            // Tomamos la primera nota como referencia para extraer los datos del cliente
            const primeraNota = notas[0];
            
            setFormValues(prevValues => ({
                ...prevValues,
                tipoComprobante: Constants.TIPO_COMPROBANTE.FACTURA, // Por defecto Factura si viene de Nota de Despacho
                tipoDocumento: Constants.TIPO_DOCUMENTO.RUC,   // Por defecto RUC
                numeroDocumento: primeraNota.Receptor.numero_documento || '',
                razonSocial: primeraNota.Receptor.razon_social || '',
                direccion: primeraNota.Receptor.direccion || '',
                //La descripcion escrita al consolidar las notas se precarga como observacion (editable)
                observacion: prevValues.observacion || observaciones || '',
                efectivo: total // Mantiene el total actualizado
            }));
        } else {
            // Si no hay notas, solo aseguramos que el efectivo refleje el total actual
            setFormValues(prevValues => ({ ...prevValues, efectivo: total }));
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [total, notas]); // Se gatilla de forma precisa si el total cambia o si seleccionan otra nota
    

    const { tipoComprobante, tipoDocumento, numeroDocumento, razonSocial, placa, direccion, efectivo, tarjeta, yape } = formValues;
    const UsuarioId = +(session?.user.id || 0);

    // Tipos de comprobante que el administrador le permite a este cliente. La factura que consolida notas de despacho
    // no se limita: es el cobro normal de un cliente que solo recibe notas.
    const { tiposPermitidos, setLimite } = useTiposPermitidos(numeroDocumento, notas.length === 0);
    const applyDiscountIfExists = useOrderAbastecimientoStore((state) => state.applyDiscountIfExists);
    const removeDiscounts = useOrderAbastecimientoStore((state) => state.removeDiscounts);
    const lockBilling = useOrderAbastecimientoStore((state) => state.lockBilling);
    const documentoActual = useRef(numeroDocumento);
    documentoActual.current = numeroDocumento;
    // Tipo que habia antes de cambiarlo por el limite del cliente: vuelve al cambiar de cliente, para que el siguiente
    // no herede, p. ej., la nota de despacho
    const cambioPorLimite = useRef<{ documento: string; anterior: string; aplicado: string } | null>(null);

    useEffect(() => {
        const cambio = cambioPorLimite.current;
        if (!cambio || cambio.documento === numeroDocumento) return;
        cambioPorLimite.current = null;
        setFormValues(prev => prev.tipoComprobante === cambio.aplicado
            ? { ...prev, tipoComprobante: tipoPorDocumento(prev.numeroDocumento, cambio.anterior) }
            : prev);
    }, [numeroDocumento]);

    // Si el tipo elegido no se le puede emitir al cliente, queda elegido el que si
    useEffect(() => {
        if (!tiposPermitidos || tiposPermitidos.includes(tipoComprobante)) return;
        const aplicado = tiposPermitidos[0];
        const documento = numeroDocumento;
        cambioPorLimite.current = { documento, anterior: cambioPorLimite.current?.anterior ?? tipoComprobante, aplicado };
        setFormValues(prev => prev.numeroDocumento === documento ? { ...prev, tipoComprobante: aplicado } : prev);
        // El serafin no lleva descuentos ni bloquea al cliente; los demas si (ver NumeroDocumento)
        if (aplicado === Constants.TIPO_COMPROBANTE.CALIBRACION || tipoComprobante !== Constants.TIPO_COMPROBANTE.CALIBRACION) return;
        lockBilling();
        getReceptorByDocumento(documento).then(async receptor => {
            if (documentoActual.current !== documento) return;
            if (receptor) setFormValues(prev => ({ ...prev, razonSocial: receptor.razon_social, direccion: receptor.direccion, placa: receptor.placa }));
            const { status } = await applyDiscountIfExists(documento);
            if (status) notify({ message: "Descuento aplicado", type: 'success' });
        }).catch(error => console.error('Error al cargar el cliente:', error));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tiposPermitidos, tipoComprobante, numeroDocumento]);

    // El cliente se pudo cargar como boleta (con su descuento) antes de saber que solo admite serafin
    useEffect(() => {
        if (tiposPermitidos && tipoComprobante === Constants.TIPO_COMPROBANTE.CALIBRACION && hayDescuentoAplicado) removeDiscounts();
    }, [tiposPermitidos, tipoComprobante, hayDescuentoAplicado, removeDiscounts]);

    // La serie activa (segun rol del usuario) decide si se puede elegir una fecha de
    // emision retroactiva para el tipo de comprobante actualmente seleccionado.
    const [permiteFechaRetroactiva, setPermiteFechaRetroactiva] = useState(false);

    useEffect(() => {
        if (!tipoComprobante || !UsuarioId) {
            setPermiteFechaRetroactiva(false);
            return;
        }
        let vigente = true;
        getSerieActivaRetroactiva(tipoComprobante, UsuarioId).then(permite => {
            if (vigente) setPermiteFechaRetroactiva(permite);
        });
        return () => { vigente = false; };
    }, [tipoComprobante, UsuarioId]);

    // Si deja de estar permitida (cambio de tipo de comprobante), se limpia la fecha elegida
    // para que no quede una fecha retroactiva "escondida" que se envie sin que se vea el campo.
    useEffect(() => {
        if (!permiteFechaRetroactiva && formValues.fechaEmision) {
            setFormValues(prevValues => ({ ...prevValues, fechaEmision: '' }));
        }
    }, [permiteFechaRetroactiva]);

    const getTitle = () => {
        if (tipoComprobante === Constants.TIPO_COMPROBANTE.NOTA_DESPACHO) return 'NOTA DE DESPACHO';
        if (tipoComprobante === Constants.TIPO_COMPROBANTE.CALIBRACION) return 'SERAFÍN (CALIBRACIÓN)';
        if (tipoDocumento === Constants.TIPO_DOCUMENTO.RUC) return 'FACTURA ELECTRÓNICA';
        if (tipoDocumento === Constants.TIPO_DOCUMENTO.DNI) return 'BOLETA ELECTRÓNICA';
        return 'Datos de venta';
    };

    const validateForm = () => {
        const sumaPagos = Number(efectivo) + Number(tarjeta) + Number(yape);
        if (orders.length === 0) {
            notify({ message: 'No hay productos en la orden', type: 'error' });
            return false;
        }

        if (!formValues.esCredito && Math.abs(sumaPagos - total) > 0.01) {
            notify({ message: 'La suma de los pagos no coincide con el total', type: 'error' });
            return false;
        }

        if (tipoComprobante === Constants.TIPO_COMPROBANTE.NOTA_DESPACHO && (tipoDocumento !== Constants.TIPO_DOCUMENTO.RUC || numeroDocumento.length !== 11)) {
            notify({ message: 'La nota de despacho se emite solo con RUC (11 dígitos)', type: 'error' });
            return false;
        }

        if (tipoComprobante === Constants.TIPO_COMPROBANTE.CALIBRACION && tipoDocumento !== Constants.TIPO_DOCUMENTO.DNI) {
            notify({ message: 'El serafín se emite solo con DNI (8 dígitos)', type: 'error' });
            return false;
        }

        //La factura exige RUC: el atajo de mas abajo que saltea las validaciones cuando el
        //documento es "0" es para el consumidor final de las boletas, y sin esta regla dejaba
        //emitir facturas a nombre de clientes varios, que SUNAT no acepta.
        if (tipoComprobante === Constants.TIPO_COMPROBANTE.FACTURA && (tipoDocumento !== Constants.TIPO_DOCUMENTO.RUC || numeroDocumento.length !== 11)) {
            notify({ message: 'La factura se emite solo con RUC (11 dígitos)', type: 'error' });
            return false;
        }

        if (boletaRequiereDni(tipoComprobante, total, numeroDocumento)) {
            notify({ message: MENSAJE_BOLETA_SIN_DNI, type: 'error' });
            return false;
        }

        if(formValues.numeroDocumento != "0"){
            if(!tipoDocumento){
                notify({ message: 'Ingrese un número de documento de 8 u 11 dígitos', type: 'error' });
                return false;            
            }

            if (tipoDocumento === Constants.TIPO_DOCUMENTO.RUC && numeroDocumento.length !== 11) {
                notify({ message: 'El RUC debe tener 11 dígitos', type: 'error' });
                return false;
            }

            if (tipoDocumento === Constants.TIPO_DOCUMENTO.DNI && numeroDocumento.length !== 8) {
                notify({ message: 'El DNI debe tener 8 dígitos', type: 'error' });
                return false;
            }
        }    
        
        //La placa es opcional, pero si se escribe debe tener formato de placa peruana (sin guiones ni palabras)
        if (!esPlacaOpcionalValida(placa)) {
            notify({ message: MENSAJE_PLACA_INVALIDA, type: 'error' });
            return false;
        }

        if(!formValues.razonSocial || formValues.razonSocial.trim() === "0"){
            notify({ message: 'Ingrese la razón social', type: 'error' });
            return false;
        }    

        return true;
    };    

    const IslaId = +(session?.user.islaId || 0);

    const handlerProcessBilling = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!validateForm() || isProcessing) return;
        setIsProcessing(true);
        // Se vuelve a leer al emitir (el limite pudo cambiar o no haber llegado aun): asi se corrige aqui, sin perder la venta
        if (notas.length === 0) {
            const permitidos = await getTiposPermitidos(numeroDocumento).catch(() => null);
            if (permitidos && !tipoPermitido(permitidos, tipoComprobante)) {
                setLimite({ documento: numeroDocumento, tipos: permitidos });
                notify({ message: mensajeTipoNoPermitido(permitidos), type: 'error' });
                setIsProcessing(false);
                return;
            }
        }
        try { 
            await procesarComprobante();
        } finally {
            setIsProcessing(false);
            router.push('/')
        }
    }

    const procesarComprobante = async () => {
        const placaVenta = normalizarPlaca(placa);
        const observacion = (formValues.observacion || '').trim();
        const receptor: IReceptor = {
            id: 0,
            tipo_documento: tipoDocumento,
            numero_documento: numeroDocumento,
            razon_social: razonSocial,
            direccion: direccion,
            placa: placaVenta
        }
        const items:IComprobanteAdminItem[] = [];
        for (const order of orders) {
            // En facturas la cantidad se calcula exacta (importe / precio) para que SUNAT no rechace el precio unitario
            const cantidadItem = tipoComprobante === Constants.TIPO_COMPROBANTE.FACTURA
                ? cantidadParaFactura(order.precio, order.precio_unitario, order.cantidad)
                : order.cantidad;
            const item:IComprobanteAdminItem = {
                cantidad: cantidadItem.toString(),
                precio_unitario: order.precio_unitario.toString(),
                valor_unitario: order.valor_unitario.toString(),
                igv: order.igv.toString(),
                descripcion: order.descripcion,
                codigo_producto: order.codigo_producto,
                medida: order.medida,
                valor_venta: order.valor,
                precio_venta: order.precio,
                valor: order.valor_unitario,
                precio: order.precio_unitario,
                igv_venta: order.igv,
                codigo: 0,
                cantidad_venta: cantidadItem,
                placa: order.placa || null
            };
            items.push(item);
        }
        const order_abastecimiento = orders.find(item => item.id_abastecimiento !== null);
        //null cuando la venta no viene de un despacho (tienda): el modelo le pone la hora local
        const fecha_abastecimiento = order_abastecimiento?.fecha_abastecimiento ? new Date(order_abastecimiento.fecha_abastecimiento) : null;
        const tiempo_abastecimiento = order_abastecimiento?.tiempo_abastecimiento || 0;
        const id_abastecimiento = order_abastecimiento?.id_abastecimiento || null;
        const cantidad = order_abastecimiento?.cantidad || 0;
        const codigo_producto = order_abastecimiento?.codigo_producto || "";
        const pistola = order_abastecimiento?.pistola || 0;
        const inicio_medidor = order_abastecimiento?.total_inicio || 0;
        const fin_medidor = order_abastecimiento?.total_final || 0;
        const ruc = process.env.NEXT_PUBLIC_RUC || ""
        const arr_notas: number[] = notas.map(nota => nota.id || 0);
        const monto_letras = numbersToLetters(total);

        const comprobante = new Comprobante(
            receptor, tipoComprobante, subTotal, totalIgv, total, tarjeta==''?0: +tarjeta, efectivo==''?0: +efectivo, yape==''?0: +yape, ruc, UsuarioId, items, placaVenta,
            fecha_abastecimiento, tiempo_abastecimiento, IslaId, id_abastecimiento, pistola, codigo_producto, cantidad, inicio_medidor, fin_medidor, monto_letras, arr_notas,
            0, "", observacion, formValues.fechaEmision || null
        )

        // Venta al credito: no se cobra en el turno (el servidor valida el credito y deja los pagos en 0)
        comprobante.es_credito = !!formValues.esCredito && (tipoComprobante === Constants.TIPO_COMPROBANTE.FACTURA || tipoComprobante === Constants.TIPO_COMPROBANTE.BOLETA);

        const validatePrev = await validatePrevBilling(id_abastecimiento);
        if(validatePrev.status){
            notify({message: validatePrev.message, type:'error'})
            return;
        }
        
        const { status, message, bill } = await saveBilling(comprobante.toPlainObject(), yapeId);

        if(status && bill){
            notify({message, type:'success'})
        }else {
            notify({message, type:'error'})
        }
        removeAllProducts();
    }
    
    return (
        <>
        <div className="flex justify-between items-center">
            <h2 className="text-2xl mb-2 font-bold text-slate-800">{getTitle()}</h2>
        </div>
        <TipoComprobanteSelector formValues={formValues} setFormValues={setFormValues} disabled={isDisabled} tiposPermitidos={tiposPermitidos} />
        <div className="flex flex-col mt-5">

            <form onSubmit={handlerProcessBilling} autoComplete="off" className="flex flex-col">
                <div className="grid grid-cols-2 gap-3">
                    {/* Pasamos 'disabled' a los inputs para bloquear edición manual si corresponde */}
                    <NumeroDocumento formValues={formValues} setFormValues={setFormValues}/>
                    <Placa formValues={formValues} setFormValues={setFormValues}/>
                    <RazonSocial formValues={formValues} setFormValues={setFormValues}/>
                    <Direccion formValues={formValues} setFormValues={setFormValues}/>
                    <Observacion formValues={formValues} setFormValues={setFormValues}/>
                    <AvisoCredito formValues={formValues} setFormValues={setFormValues} total={total}/>
                    <FechaEmision formValues={formValues} setFormValues={setFormValues} permiteRetroactiva={permiteFechaRetroactiva} />
                    <TipoPago total={total} formValues={formValues} setFormValues={setFormValues} />
                    <YapeDeLaVenta formValues={formValues} elegido={yapeId} onElegir={setYapeId} />

                    <div className="col-span-2">
                        <button 
                            className={`${isProcessing ? "btn-disabled" : "btn-primary"} px-5 py-2 mt-3 w-full`} 
                            disabled={isProcessing}
                            type="submit"
                        >
                            {isProcessing ? 'Procesando...' : 'Emitir comprobante'}
                        </button>
                    {/* 3. MENSAJE VISUAL INFO: Informa al operario que los datos provienen de una Nota */}
                    {isDisabled && (
                        <div className="mb-4 bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded-lg text-xs font-medium">
                            ⚠️ Facturación global activa: Los datos del cliente se han cargado automáticamente desde las notas de despacho consolidadas.
                        </div>
                    )}

                    </div>

                </div>
            </form>
        </div>            
        </>
    )
}