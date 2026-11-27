import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Inicio' };

export default function Inicio() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">COREXA Gym</h1>
      <p>Gestión de socios, membresías y pagos para gimnasios.</p>
      <Link href="/login" className="underline">
        Iniciar sesión
      </Link>
    </main>
  );
}
