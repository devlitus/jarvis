**He corregido el error de inicio de sesión, señor.** La sesión caducaba antes de tiempo porque el servidor comparaba segundos con milisegundos.

- **Causa:** la función que valida el token leía mal la fecha de caducidad.
- **Cambio:** ahora ambas fechas se convierten a la misma unidad antes de compararlas.
- **Pruebas:** he añadido dos casos nuevos y todas las pruebas pasan.

```ts
const caducado = exp * 1000 < Date.now();
```

Queda un detalle pendiente. El token de renovación usa la misma lógica en otro archivo, y convendría revisarlo antes de publicar. No lo he modificado, porque no formaba parte del encargo.

¿Desea que aplique allí la misma corrección?

🔊 He corregido el inicio de sesión, señor. ¿Desea que revise también el token de renovación?
