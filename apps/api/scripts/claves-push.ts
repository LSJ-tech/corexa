/**
 * Genera el par de claves VAPID de los avisos al celular.
 *
 * Uso: pnpm --filter @corexa/api push:claves
 *
 * La clave PRIVADA es un secreto: pégala directamente en Render (corexa-api → Environment) como
 * VAPID_PRIVATE_KEY. No la guardes en el repositorio, no la pegues en chats ni en tickets.
 */
import { generateVAPIDKeys } from 'web-push';

const { publicKey, privateKey } = generateVAPIDKeys();

process.stdout.write(
  [
    'Pega estas variables en Render (corexa-api → Environment):',
    '',
    'PUSH_MODO=real',
    `VAPID_PUBLIC_KEY=${publicKey}`,
    `VAPID_PRIVATE_KEY=${privateKey}`,
    'VAPID_CONTACTO=mailto:<un correo tuyo>',
    '',
    'La clave privada no se vuelve a mostrar. Si la pierdes, genera otro par: los aparatos ya',
    'suscritos tendrán que volver a activar los avisos.',
    '',
  ].join('\n'),
);
