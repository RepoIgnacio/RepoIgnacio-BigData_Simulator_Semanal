# unlockingStreaming: códigos para desbloquear streaming
Carpeta **solo para docentes**. Contiene el generador de los códigos que habilitan la actividad de streaming del Centro de datos. Los estudiantes no la usan.

## Idea
- Al levantar el entorno, el estudiante ve solo **batch**. Streaming aparece con un candado.
- Al comenzar la experiencia 3, el docente genera un **código** para su sección y se lo entrega al curso. Los estudiantes lo escriben en la página de streaming (y su clave de acceso). Queda habilitado y no vuelve a bloquearse.

## Qué necesita el docente
1. **Python 3.9 o superior.** No hay que instalar nada más.
2. **El archivo `generar_codigo.py`.** Basta ese único archivo; se puede descargar directamente desde GitHub.
3. **La frase secreta de docentes**, que entrega el coordinador. **No está en el repositorio.** Es lo único que protege los códigos.

## Generar un código
```bash
python generar_codigo.py codigo --plataforma semanal
```
- Pide la frase (no se ve al escribir). También puede definir la variable de entorno `BIY_FRASE`.
- Imprime el código (empieza con `BIY1.`). Se entrega a los estudiantes por el AVA o en clase.
- El código es **siempre el mismo** para la plataforma y no caduca: sirve para todas las secciones. Si se filtra, la única forma de invalidarlo es cambiar la frase (ver más abajo).
- Si la frase está mal escrita, el programa lo avisa y no genera nada.
- Quien ya desbloqueó conserva el acceso, aunque después se cambie la frase.

Para comprobar un código: `python generar_codigo.py verificar --plataforma semanal "BIY1...."`.

## Cómo funciona por dentro
- La frase se convierte, con una función lenta (scrypt), en la clave con la que se firma cada código.
- La plataforma solo conoce la **clave pública** (carpeta `claves_publicas/`, montada en el contenedor): puede comprobar un código, pero no fabricarlo. El mismo dato público está dentro de `generar_codigo.py` para detectar frases mal escritas.
- El código lleva la plataforma (`semanal` o `parcial`) y la fase (`streaming`). Cada plataforma deriva una clave distinta aunque se use la misma frase, así que un código de una no sirve en la otra.

## Para el coordinador
- **La frase** la define el coordinador y se comparte solo con los docentes. Guárdela en un lugar seguro (por ejemplo, un gestor de contraseñas).
- **Registrarla** (la primera vez y cada vez que se cambie la frase):
  ```bash
  python generar_codigo.py publica --plataforma semanal
  ```
  Escribe `claves_publicas/semanal_docentes.pem` y deja la clave pública dentro de `generar_codigo.py`. Suba ambos archivos al repositorio.
- **Cambiar la frase** (por ejemplo, al terminar el semestre o si se filtra): repita el paso anterior con la frase nueva. Los códigos antiguos dejan de servir en los entornos que se creen después. Los entornos ya creados mantienen la clave que tenían.
- **Retirar a un docente**: cambie la frase y compártala solo con los demás.

## Qué tener presente
- Es un bloqueo pedagógico, no una barrera de seguridad total: el código de streaming está en el repositorio público. Quien conozca la frase puede generar códigos, así que no la publique.
- Si un estudiante reinicia el laboratorio (Reset), debe escribir de nuevo el código.
- Para volver a bloquear una instancia (solo pruebas): `DELETE FROM configuracion WHERE clave = 'fase_streaming';` y reiniciar el contenedor `backend`.