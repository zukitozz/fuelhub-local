'use client'
import { IBillingForm } from '@/interfaces/billing.interface';
import { useOrderAbastecimientoStore } from '@/store';
import { nombresTipos, TIPOS_COMPROBANTE_CLIENTE } from '@/utils/tipos-comprobante-cliente';

interface Props {
    formValues: IBillingForm;
    setFormValues: (values: IBillingForm) => void;
    disabled?: boolean;
    // Tipos que se le pueden emitir al cliente cargado; null = todos
    tiposPermitidos?: string[] | null;
}

export const TipoComprobanteSelector = ({ formValues, setFormValues, disabled = false, tiposPermitidos = null }: Props) => {
    const opciones = TIPOS_COMPROBANTE_CLIENTE.filter(({ tipo }) => !tiposPermitidos || tiposPermitidos.includes(tipo));
    const removeDiscounts = useOrderAbastecimientoStore((state) => state.removeDiscounts);
    const unlockBilling = useOrderAbastecimientoStore((state) => state.unlockBilling);

    const handlerSelect = (tipo: string) => {
        if (tipo === formValues.tipoComprobante) return;

        // Cambiar de tipo de comprobante reinicia el cliente: se borra el documento,
        // se revierten los descuentos aplicados y se desbloquean los campos para el nuevo cliente
        removeDiscounts();
        unlockBilling();
        setFormValues({
            ...formValues,
            tipoComprobante: tipo,
            tipoDocumento: '',
            numeroDocumento: '',
            razonSocial: '',
            direccion: '',
            placa: ''
        });
    };

    return (
        <div className="flex flex-wrap gap-2">
            {opciones.map(({ label, tipo }) => {
                const activo = formValues.tipoComprobante === tipo;
                return (
                    <button
                        key={tipo}
                        type="button"
                        disabled={disabled}
                        onClick={() => handlerSelect(tipo)}
                        className={`px-4 py-2 rounded-md border-2 text-sm font-bold transition-colors ${
                            activo
                                ? 'border-blue-600 bg-blue-600 text-white shadow-md'
                                : 'border-blue-600 bg-white text-blue-700 hover:bg-blue-50'
                        } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                        {label}
                    </button>
                );
            })}
            {tiposPermitidos && (
                <p role="status" className="w-full text-sm font-semibold text-amber-700">
                    A este cliente solo se le emite: {nombresTipos(tiposPermitidos)}
                </p>
            )}
        </div>
    );
};
