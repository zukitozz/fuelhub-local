"use client";
import { Title } from "@/components";
import { consultarContribuyente, saveDescuento, getReceptorByDocumento } from '@/actions';
import { useState } from 'react';
import { IDescuentoTable, IProduct } from '@/interfaces';
import { useRouter } from "next/navigation";
import Link from "next/link";
import { IoArrowBack } from "react-icons/io5";
import { notify } from "@/utils/notify";
import { mensajeSinDatos, situacionSunat } from "@/utils/contribuyente";

interface Props {
  descuento: IDescuentoTable
  productos: IProduct[]
}

export const DescuentosForm = ({ descuento, productos }: Props) => {
    const router = useRouter();
    const [formValues, setFormValues] = useState<IDescuentoTable>(descuento);
    const newProduct = descuento.id==0;
    const handleChangeMonto = (event: React.ChangeEvent<HTMLInputElement>) => {
        setFormValues({ ...formValues, monto_descuento: +event.target.value });
    };
    const handleChangeRuc = (event: React.ChangeEvent<HTMLInputElement>) => {
        setFormValues({ ...formValues, numero_documento: event.target.value });
    };
    const handleChangeProducto = (event: React.ChangeEvent<HTMLSelectElement>) => {
        setFormValues({ ...formValues, codigo_producto: event.target.value });
    };
    const handleChangeEstado = (event: React.ChangeEvent<HTMLSelectElement>) => {
        setFormValues({ ...formValues, estado: +event.target.value });
    };
    const handleKeyNumeroDocumento = async (event: { key: string; preventDefault: () => void; }) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            const receptor = await getReceptorByDocumento(formValues.numero_documento);
            if(receptor){
                notify({message: "Cargando datos del cliente", type:'success'})
                setFormValues({ ...formValues,  cliente: receptor.razon_social });
            }else{
                const documento = formValues.numero_documento;
                const resultado = await consultarContribuyente(documento).catch(() => ({ tipo: 'no-disponible' as const }));
                const cliente = resultado.tipo === 'encontrado' ? resultado.contribuyente.razonSocial ?? '' : '';
                // Se aplica sobre los valores actuales: la consulta puede tardar y el documento pudo cambiar
                setFormValues(actual => actual.numero_documento === documento ? { ...actual, cliente } : actual);
                if(resultado.tipo === 'encontrado'){
                    const { texto, alerta } = situacionSunat(resultado.contribuyente);
                    notify({message: texto, type: alerta ? 'error' : 'success'});
                }else{
                    // El nombre no se guarda con el descuento: sale del cliente registrado con ese documento
                    const indicacion = resultado.tipo === 'numero-invalido' ? '' : '. Registre al cliente en Clientes para ponerle nombre';
                    notify({message: `${mensajeSinDatos(resultado.tipo, documento)}${indicacion}`, type:'error'});
                }
            }
        }
    };    
    const handlerProcessBilling = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!formValues.numero_documento || !formValues.codigo_producto) {
            notify({ message: 'Ingrese el documento del cliente y seleccione el producto', type: 'error' });
            return;
        }
        if (!formValues.monto_descuento || formValues.monto_descuento <= 0) {
            notify({ message: 'Ingrese un monto de descuento mayor a 0', type: 'error' });
            return;
        }
        try {
            const { success, message } = await saveDescuento(formValues);
            notify({ message, type: success ? 'success' : 'error' });
            if (success) router.push('/admin/descuentos');
        } catch {
            notify({ message: 'Error al guardar el descuento, intente nuevamente', type: 'error' });
        }
    }

    return (
      <div className="flex justify-center items-center mb-72 px-10 sm:px-0">
        <div className="flex flex-col w-[1000px]">
            <Title title={ newProduct? 'Creación del descuento':'Modificación del descuento' } />
            <Link
              href="/admin/descuentos/"
              className="flex items-center mt-5 p-2 hover:bg-gray-100 rounded transition-all"
            >
              <IoArrowBack size={30} />
              <span className="ml-3 text-xl">Regresar</span>
            </Link>
            <br/>
            <form onSubmit={handlerProcessBilling} autoComplete="off" className="flex flex-col">
                <div className="grid grid-cols-2 gap-3">
                    <div className='col-span-1'>
                        <label htmlFor="nomnbre">Cliente documento</label>
                        <input
                            className="px-5 py-2 border bg-gray-200 rounded w-full"
                            type="text"
                            name="nomnbre"
                            defaultValue={ descuento?.numero_documento }
                            disabled = { !newProduct } 
                            onChange={ handleChangeRuc }
                            onKeyDown={ handleKeyNumeroDocumento }
                        />
                    </div> 
                    <div className='col-span-1'>
                        <label htmlFor="descripcion">Cliente nombre</label>
                        <input
                            className="px-5 py-2 border bg-gray-200 rounded w-full"
                            type="text"
                            name="descripcion" 
                            value={ formValues.cliente }
                            disabled = { true } 
                        />
                    </div>
                    <div className='col-span-1'>
                        <label htmlFor="medida">Producto</label>
                        <select name="medida" className="px-5 py-2 border bg-gray-200 rounded w-full" onChange={ handleChangeProducto } defaultValue={descuento?.codigo_producto} disabled = { !newProduct }>
                            <option value={''}>Seleccione</option>
                            {
                                productos.map(item=> (<option key={item.id} value={item.codigo}>{item.nombre}</option>))
                            }
                        </select>
                    </div> 
                    <div className='col-span-1'>
                        <label htmlFor="monto_descuento">Monto descuento (S/ por galón)</label>
                        <input
                            className="px-5 py-2 border bg-gray-200 rounded w-full"
                            type="text"
                            name="monto_descuento"
                            defaultValue={ descuento?.monto_descuento }
                            onChange={ handleChangeMonto }
                        />
                    </div>
                    <div className='col-span-1'>
                        <label htmlFor="medida">Estado</label>
                        <select name="medida" className="px-5 py-2 border bg-gray-200 rounded w-full" onChange={ handleChangeEstado } defaultValue={descuento?.estado}>
                            <option value={''}>Seleccione</option>
                            <option value={1}>Activo</option>
                            <option value={0}>Inactivo</option>
                        </select>
                    </div>                     
                    <div className="col-span-2">
                        <button className={`btn-primary px-5 py-2 mt-3 w-full`} disabled={false} type="submit">
                            { newProduct?'Crear descuento':'Editar descuento'}
                        </button>                        
                    </div>                    
                </div>
            </form>
        </div>
      </div>
    );
}