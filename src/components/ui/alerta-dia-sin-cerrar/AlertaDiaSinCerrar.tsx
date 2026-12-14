"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { IoWarningOutline } from 'react-icons/io5';
import { obtieneDiasSinCerrar, IDiaSinCerrar } from '@/actions/cierredia/dias-sin-cerrar';

// Cada cuanto se vuelve a consultar aunque nadie navegue (pantalla de despacho abierta toda la noche)
const INTERVALO_MS = 5 * 60 * 1000;

const formatoDia = (dia: string) => {
    const [y, m, d] = dia.split('-');
    return `${d}/${m}/${y}`;
};

// Aviso fijo y no descartable: se queda mientras haya un dia anterior sin cerrar.
// No bloquea el despacho, solo informa.
export const AlertaDiaSinCerrar = () => {
    const { data: session } = useSession();
    const isAdmin = session?.user?.rol === 'ADMIN_ROLE';
    const pathname = usePathname();
    const [dias, setDias] = useState<IDiaSinCerrar[]>([]);

    useEffect(() => {
        let activo = true;
        const consultar = () => obtieneDiasSinCerrar()
            .then(r => { if (activo) setDias(r); })
            .catch(() => { /* informativo: si falla, no se muestra */ });
        consultar();
        const id = setInterval(consultar, INTERVALO_MS);
        return () => { activo = false; clearInterval(id); };
    }, [pathname]);

    if (dias.length === 0) return null;

    const fechas = dias.map(d => formatoDia(d.dia)).join(', ');
    const turnos = dias.reduce((s, d) => s + Number(d.turnos || 0), 0);
    const texto = dias.length === 1
        ? `No se ha cerrado el día ${fechas}`
        : `No se han cerrado los días ${fechas}`;

    return (
        <div role="alert" className="sticky top-0 z-[5] w-full bg-amber-400 text-amber-950 border-b-2 border-amber-600 shadow">
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-sm sm:text-base font-semibold text-center">
                <IoWarningOutline size={24} className="animate-pulse shrink-0" />
                <span>
                    {texto} ({turnos} turno{turnos === 1 ? '' : 's'} sin consolidar).{' '}
                    {isAdmin
                        ? 'Realiza el cierre de día.'
                        : 'Avisa al administrador. Puedes seguir despachando con normalidad.'}
                </span>
                {isAdmin && pathname !== '/admin/cierredia' && (
                    <Link href="/admin/cierredia" className="rounded bg-amber-900 text-white px-3 py-1 text-sm hover:bg-amber-800">
                        Ir a Cierre de día
                    </Link>
                )}
            </div>
        </div>
    );
};
