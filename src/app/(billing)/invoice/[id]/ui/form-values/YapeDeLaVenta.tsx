import { useEffect } from 'react';
import useSWR from 'swr';
import { CONSULTA_YAPES, URL_YAPES } from '@/components/ui/barra-yape/consulta';
import { LogoYape } from '@/components/ui/barra-yape/LogoYape';
import { IBillingForm, IRespuestaPagosYape } from '@/interfaces';
import { Constants, currencyFormat } from '@/utils';

interface Props {
    formValues: IBillingForm;
    elegido: string | null;
    onElegir: (pagoId: string | null) => void;
}

// Al pagar con Yape, el grifero elige cual de los Yapes recibidos en su isla es el de esta venta.
// Es opcional: el celular puede avisar tarde y la venta no se detiene por eso.
export const YapeDeLaVenta = ({ formValues, elegido, onElegir }: Props) => {
    const { tipoComprobante, tipoDocumento, esCredito } = formValues;
    const monto = Number(formValues.yape) || 0;
    const seEmite = tipoComprobante !== Constants.TIPO_COMPROBANTE.NOTA_DESPACHO && tipoComprobante !== Constants.TIPO_COMPROBANTE.CALIBRACION;
    const conYape = monto > 0 && !esCredito && seEmite;
    const { data } = useSWR<IRespuestaPagosYape>(conYape ? URL_YAPES : null, CONSULTA_YAPES.leer, CONSULTA_YAPES.opciones);

    const libres = !conYape ? [] : (data?.recibidos ?? [])
        .filter(y => !y.venta && y.estado !== 'REVISION' && Math.abs(y.monto - monto) < 0.001);
    const elegidoVigente = libres.some(y => y.pagoId === elegido);

    // Si cambia el monto, o el Yape se uso en otra venta, la eleccion ya no vale. Una lectura fallida no la borra.
    const yaNoVale = !!elegido && (!conYape || (!!data?.recibidos && !elegidoVigente));
    useEffect(() => {
        if (yaNoVale) onElegir(null);
    }, [yaNoVale, onElegir]);

    if (!conYape || !data?.activo) return null;

    return (
        <fieldset className="col-span-2 rounded border border-[#742284]/30 bg-[#742284]/5 p-3">
            <legend className="flex items-center gap-2 px-1 font-semibold text-[#742284]">
                <LogoYape size={22} /> Elige el Yape de esta venta
            </legend>
            {data.recibidos === null && (
                <p className="text-sm text-gray-700">No se pudieron leer los Yapes. Puedes emitir igual.</p>
            )}
            {data.recibidos !== null && libres.length === 0 && (
                <p className="text-sm text-gray-700">
                    No hay Yapes de {currencyFormat(monto)} sin comprobante. Si acaba de llegar aparece solo; también puedes emitir sin elegirlo.
                </p>
            )}
            <div className="flex max-h-60 flex-col gap-2 overflow-y-auto">
                {libres.map(yape => (
                    <label
                        key={yape.pagoId}
                        className={`flex cursor-pointer items-center gap-3 rounded border bg-white px-3 py-2 ${yape.pagoId === elegido ? 'border-[#742284] ring-1 ring-[#742284]' : 'border-gray-200 hover:border-[#742284]/50'}`}
                    >
                        <input
                            type="checkbox"
                            className="h-5 w-5 accent-[#742284]"
                            checked={yape.pagoId === elegido}
                            onChange={() => onElegir(yape.pagoId === elegido ? null : yape.pagoId)}
                        />
                        <span className="text-lg font-bold text-[#742284]">{currencyFormat(yape.monto)}</span>
                        <span className="flex-1 font-semibold">{yape.pagador || 'Nombre no disponible'}</span>
                        <span className="text-right text-sm text-gray-700">
                            {yape.hora}<br />Cód. {yape.codigo_seguridad ?? '—'}
                        </span>
                    </label>
                ))}
            </div>
        </fieldset>
    );
};
