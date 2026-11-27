# Cuentas y skins en Ruby Client

## Cuenta Microsoft Premium

En **Cuentas**, selecciona **Iniciar sesi?n con Microsoft**. El flujo usa `msmc` para la autenticaci?n Microsoft/Xbox y comprueba el perfil de Minecraft Java. Ruby persiste el token de sesi?n con `safeStorage` de Electron (cifrado del sistema); nunca almacena contrase?as. Si el sistema no ofrece almacenamiento seguro, la cuenta queda disponible en la sesi?n actual y pedir? volver a iniciar sesi?n despu?s de cerrar Ruby. Se pueden agregar varias cuentas y cambiar la activa.

Al iniciar el juego, la sesi?n Microsoft se renueva y se entrega a Minecraft Launcher Core. Si no puede renovarse, inicia sesi?n otra vez desde **Cuentas**.

## Cuenta Offline

Escribe un nombre de 3 a 16 letras, n?meros o guion bajo y crea/selecciona un jugador local. Su UUID se genera con el algoritmo offline est?ndar de Minecraft. Estos perfiles sirven para mundos locales y servidores que admiten autenticaci?n offline; servidores que exigen autenticaci?n oficial los rechazar?n.

## Skins

Las skins oficiales de Microsoft se cargan para la vista previa. En **Skins**, tambi?n se puede importar un PNG local de 64?64 o 64?32 p?xeles (hasta 1 MB) por cuenta. Ese PNG solo se guarda en este dispositivo y no modifica la skin oficial.
