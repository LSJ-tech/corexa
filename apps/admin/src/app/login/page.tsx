import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Iniciar sesión' };

/** Pantalla vacía a propósito: el formulario se construye en el Sprint 1B. */
export default function Login() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Iniciar sesión</h1>
      <p>El acceso al panel todavía no está disponible.</p>
    </main>
  );
}
