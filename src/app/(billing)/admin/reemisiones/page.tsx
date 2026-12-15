import { Title } from "@/components";
import { ReemisionPanel } from "./ReemisionPanel";

export default function Reemisiones() {
    return (
        <div className="flex justify-center items-center mb-7 px-10 sm:px-0">
            <div className="flex flex-col w-full max-w-[1300px]">
                <Title title={`Reemisión de facturas no aceptadas por SUNAT`} />
                <div className='bg-white rounded-lg mx-4 p-4'>
                    <ReemisionPanel />
                </div>
            </div>
        </div>
    );
}
