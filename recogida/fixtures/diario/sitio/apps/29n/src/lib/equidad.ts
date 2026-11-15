// Fixture for --seco: only the site's VEREDICTO_POR_ETIQUETA (apps/29n/src/lib/equidad.ts), which fusionar reads as text.
export const VEREDICTO_POR_ETIQUETA: Record<string, Record<string, string>> = {
  // Labels seen on the published findings; add a label here before using it in a matiz.
  'Maldita.es': { Falso: 'Engañoso', Alerta: 'Engañoso', Verdadero: 'Respaldado', Contexto: 'Matizable' },
  Newtral: { Falso: 'Engañoso' },
  Verificat: { "T'ho expliquem": 'Matizable', 'No comprovable': 'Sin datos' },
};
