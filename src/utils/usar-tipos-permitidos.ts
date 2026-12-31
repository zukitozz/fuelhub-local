'use client';
import { useEffect, useState } from 'react';
import { getTiposPermitidos } from '@/actions';

interface ILimite {
    documento: string;
    tipos: string[] | null;
}

// Tipos de comprobante que se le pueden emitir al cliente del documento escrito (null = sin limite o aun sin leer).
// Se lee por documento y no al cargar el cliente, asi vale igual si se elige por documento, placa o razon social.
export const useTiposPermitidos = (documento: string, activo = true) => {
    const [limite, setLimite] = useState<ILimite>({ documento: '', tipos: null });

    useEffect(() => {
        if (!activo || !/^(\d{8}|\d{11})$/.test(documento)) return;
        let vigente = true;
        getTiposPermitidos(documento)
            .then(tipos => { if (vigente) setLimite({ documento, tipos }); })
            .catch(() => { /* sin respuesta no se limita la pantalla: el servidor valida al emitir */ });
        return () => { vigente = false; };
    }, [documento, activo]);

    return { tiposPermitidos: activo && limite.documento === documento ? limite.tipos : null, setLimite };
};
