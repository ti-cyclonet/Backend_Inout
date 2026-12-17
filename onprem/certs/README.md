Coloca aquí el certificado para HTTPS (opcional):

- `fullchain.pem` — certificado del servidor con la cadena intermedia
- `privkey.pem` — clave privada

Con ambos archivos, nginx activa HTTPS al reiniciar (`docker compose restart web`).
Estos archivos no se versionan.
