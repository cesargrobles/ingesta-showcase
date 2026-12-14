# Instalar Ingesta en Windows

Guía paso a paso para poner Ingesta en marcha en un PC con Windows 10 u 11.
La primera vez lleva entre 30 y 45 minutos, casi todo de descargas.

Qué vas a tener al final: Ingesta funcionando en tu propio PC, con tu propia
base de datos. Lo que subas aquí no se ve en otros ordenadores, y lo que suban
otros no se ve aquí.

## Antes de empezar

- Windows 10 u 11 de 64 bits, con unos 10 GB libres en disco.
- Conexión a internet para descargar los programas y el proyecto.
- Las claves de los modelos. Se crean en la web de cada proveedor: no están
  en el repositorio ni deben estarlo.

Todos los comandos se escriben en el **Símbolo del sistema**: pulsa la tecla
Windows, escribe `cmd` y pulsa Intro. No uses PowerShell: bloquea `pnpm` con el
aviso "la ejecución de scripts está deshabilitada en este sistema".

## 1. Instalar los programas (solo la primera vez)

Copia y pega estas tres líneas, una cada vez. Si Windows pide permiso, acepta.

```
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Docker.DockerDesktop -e
```

Si `winget` no existe en tu Windows, descarga los instaladores desde
https://git-scm.com/downloads, https://nodejs.org y
https://www.docker.com/products/docker-desktop/ y deja las opciones que vienen
marcadas.

Después:

1. **Reinicia el PC.**
2. Abre **Docker Desktop** desde el menú Inicio y acepta las condiciones. Si
   pide instalar o actualizar WSL, acepta y vuelve a reiniciar. Está listo
   cuando abajo a la izquierda pone "Engine running".
3. Abre un Símbolo del sistema **nuevo** y pega:

```
npm install -g pnpm@10.33.0
```

## 2. Descargar Ingesta

```
cd %USERPROFILE%\Documents
git clone https://github.com/cesargrobles/ingesta-showcase.git
cd ingesta-showcase
```



## 3. Preparar el proyecto y la base de datos

Docker Desktop tiene que estar abierto. Pega estas líneas, una cada vez, y
espera a que termine cada una:

```
pnpm install
pnpm db:start
pnpm db:env
```

- `pnpm db:start` descarga varios GB la primera vez: entre 10 y 20 minutos.
  Las siguientes veces tarda unos segundos.
- `pnpm db:env` crea el archivo `.env.local` con la dirección y las claves de
  tu base de datos. No hay que copiar nada a mano.

## 4. Poner las claves de los modelos

Abre el archivo de configuración:

```
notepad .env.local
```

Ve al final del archivo, pega las líneas de tu extractor (empiezan por
`LLM_`, `ANTHROPIC_API_KEY` y `GEMINI_API_KEY`), guarda y cierra. Si alguna de
esas líneas ya aparece más arriba vacía, no pasa nada: vale la última.

Estas claves son secretas. No las envíes por correo ni las subas a ningún
sitio.

## 5. Crear tu usuario

Cambia el correo y el nombre por los tuyos:

```
pnpm user:create --email nombre@ejemplo.com --name "Nombre Apellido"
```

El comando muestra una contraseña **una sola vez**: apúntala. El primer usuario
que se crea es el administrador.

## 6. Arrancar Ingesta

```
pnpm dev
```

Abre http://localhost:3000 en el navegador y entra con tu correo y la
contraseña del paso 5. Deja abierta la ventana del Símbolo del sistema mientras
uses Ingesta; para pararla, pulsa Ctrl+C en ella.

Para comprobar que las claves funcionan: **Ajustes → Extractores → Probar
conexión**.

## El día a día

1. Abre Docker Desktop y espera a "Engine running".
2. En el Símbolo del sistema:

```
cd %USERPROFILE%\Documents\ingesta-showcase
pnpm db:start
pnpm dev
```

Tus documentos se conservan aunque apagues el PC.

## Actualizar a una versión nueva

Con Docker Desktop abierto y la base de datos arrancada (`pnpm db:start`):

```
cd %USERPROFILE%\Documents\ingesta-showcase
git pull
pnpm install
pnpm db:migrate
pnpm dev
```

Tus documentos y tu usuario se mantienen.

## Si algo falla

| Lo que ves | Qué hacer |
|---|---|
| `"pnpm" no se reconoce como un comando` | Cierra el Símbolo del sistema y abre uno nuevo. Si sigue igual, repite `npm install -g pnpm@10.33.0`. |
| `la ejecución de scripts está deshabilitada` | Estás en PowerShell. Usa el Símbolo del sistema (`cmd`). |
| `Cannot connect to the Docker daemon` o `docker daemon is not running` | Docker Desktop no está abierto o aún está arrancando. Ábrelo y espera a "Engine running". |
| `bind: An attempt was made to access a socket in a way forbidden by its access permissions` | Windows tiene reservado un puerto. Abre el Símbolo del sistema **como administrador**, ejecuta `net stop winnat` y luego `net start winnat`, y repite `pnpm db:start`. |
| `The local database is not running` al hacer `pnpm db:env` | Falta `pnpm db:start`, o Docker Desktop está cerrado. |
| La página dice que Supabase no está configurado | Ejecuta `pnpm db:env` y vuelve a arrancar con `pnpm dev`. |
| No deja entrar con tu correo y contraseña | La base de datos no está arrancada (`pnpm db:start`) o la contraseña no es la del paso 5. Puedes crear otro usuario con otro correo. |
| Los documentos se quedan en "Error" al extraer | Revisa las claves del paso 4 y prueba la conexión en Ajustes. Después de cambiar `.env.local` hay que parar (`Ctrl+C`) y volver a ejecutar `pnpm dev`. |
| `pnpm dev` dice que el puerto 3000 está en uso | Usa la dirección que muestra en pantalla (por ejemplo http://localhost:3001). |

Para empezar de cero con la base de datos (borra **todos** los documentos y
usuarios de este PC): `pnpm db:reset`, y después el paso 5 otra vez.
