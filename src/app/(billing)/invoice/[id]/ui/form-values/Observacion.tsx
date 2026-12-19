import { IBillingForm } from '@/interfaces';
import React from 'react'

// Se guarda en Comprobantes.comentario (nvarchar 255). Sale en el PDF del comprobante ("Observaciones").
// No se envia a SUNAT. Se deja margen para lo que agregan las reemisiones al comentario.
export const OBSERVACION_LONGITUD_MAXIMA = 200;

interface Props {
    formValues: IBillingForm;
    setFormValues: (values: IBillingForm) => void;
}
export const Observacion = ({ formValues, setFormValues }: Props) => {
    const handleChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
        setFormValues({ ...formValues, observacion: event.target.value.slice(0, OBSERVACION_LONGITUD_MAXIMA) });
    };
    return (
        <div className="col-span-2">
            <label htmlFor="observacion">Observación (opcional)</label>
            <textarea
                className="px-5 py-2 border bg-gray-200 focus:bg-white rounded w-full outline-none"
                name="observacion"
                id="observacion"
                rows={2}
                maxLength={OBSERVACION_LONGITUD_MAXIMA}
                value={ formValues.observacion ?? '' }
                onChange={ handleChange }
            />
        </div>
    )
}
