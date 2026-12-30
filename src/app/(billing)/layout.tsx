import { auth } from "@/auth.config";
import { AlertaDiaSinCerrar, BarraYape, TopMenu } from "@/components";
import { Sidebar } from "@/components/ui/sidebar/Sidebar";
import { Constants } from "@/utils/constants";
import { cajaDeIsla } from "@/utils/caja-isla";
import { payhubActivo } from "@/utils/payhub";
import { redirect } from 'next/navigation';

export default async function BillingLayout( { children }: {
  children: React.ReactNode;
} ) {
  const session = await auth();

  if ( !session?.user ) {
    redirect('/auth/login');
  }

  // Solo para el grifero, con PAYHUB_ACTIVO=true y en una isla con caja de PayHub; si no, el diseño queda igual que siempre
  const conBarraYape = payhubActivo() && session.user.rol !== Constants.ROL.ADMIN_ROLE
    && await cajaDeIsla(session.user.islaId) !== null;

  return (
    <main className="min-h-screen">
      <AlertaDiaSinCerrar />
      <TopMenu />
      <Sidebar />
      <div className={conBarraYape ? 'con-barra-yape' : undefined}>
        { conBarraYape && <BarraYape usuarioId={String(session.user.id)} /> }
        <div className="px-0 sm:px-10 min-w-0 flex-1">
          { children }
        </div>
      </div>
    </main>
  );
}