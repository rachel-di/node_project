import { z } from 'zod'
import type { WeatherClient, DocsFileSystem, ToolDefinition } from './ports.js'

// ── Définitions des tools (format Ollama) ────────────────────────────────────

export const toolDefinitions: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Retourne la météo actuelle pour une ville. Utilise une API publique.',
      parameters: {
        type: 'object',
        required: ['city'],
        properties: { city: { type: 'string', description: 'Nom de la ville (ex: Paris, Lyon, Bordeaux)' } }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'calculator',
      description: 'Évalue une expression mathématique simple (ex: "2 + 3 * 4", "sqrt(16)").',
      parameters: {
        type: 'object',
        required: ['expression'],
        properties: { expression: { type: 'string', description: 'Expression mathématique à évaluer' } }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_datetime',
      description: "Retourne la date et l'heure actuelle.",
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_local_file',
      description: "Lit le contenu d'un fichier dans le dossier ./docs du projet.",
      parameters: {
        type: 'object',
        required: ['filename'],
        properties: { filename: { type: 'string', description: 'Nom du fichier dans ./docs (ex: "notes.md")' } }
      }
    }
  }
]

// ── Schémas Zod ──────────────────────────────────────────────────────────────

const argSchemas = {
  get_weather:     z.object({ city: z.string().min(1) }),
  calculator:      z.object({ expression: z.string().min(1) }),
  get_datetime:    z.object({}).passthrough(),
  read_local_file: z.object({ filename: z.string().min(1) }),
} satisfies Record<string, z.ZodTypeAny>

type ToolName = keyof typeof argSchemas

// ── Implémentations pures (seul calculator et get_datetime sont sans dépendance) ─

function calculator({ expression }: { expression: string }): string {
  const safe = /^[\d\s+\-*/().^%,a-z]+$/i
  if (!safe.test(expression)) throw new Error(`Expression non autorisée: ${expression}`)

  const sanitised = expression
    .replace(/\^/g, '**')
    .replace(/sqrt/g, 'Math.sqrt')
    .replace(/abs/g, 'Math.abs')
    .replace(/floor/g, 'Math.floor')
    .replace(/ceil/g, 'Math.ceil')
    .replace(/round/g, 'Math.round')
    .replace(/pi/gi, 'Math.PI')

  const mathFn = new Function('Math', `"use strict"; return (${sanitised})`) as (m: typeof Math) => number
  const result = mathFn(Math)
  if (typeof result !== 'number' || !isFinite(result)) throw new Error('Résultat invalide')
  return String(result)
}

function get_datetime(): string {
  return new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })
}

// ── Exécuteur principal (reçoit les dépendances en paramètre) ────────────────

export interface ToolDeps {
  weather: WeatherClient
  docs: DocsFileSystem
}

export async function executeTool(name: string, rawArgs: unknown, deps: ToolDeps): Promise<string> {
  if (!(name in argSchemas)) throw new Error(`Tool inconnu: ${name}`)
  const toolName = name as ToolName

  const schema = argSchemas[toolName]
  const parsed = schema.safeParse(rawArgs)
  if (!parsed.success) {
    throw new Error(`Arguments invalides pour ${name}: ${parsed.error.message}`)
  }

  switch (toolName) {
    case 'get_weather':
      return deps.weather.getWeather((parsed.data as { city: string }).city)
    case 'calculator':
      return calculator(parsed.data as { expression: string })
    case 'get_datetime':
      return get_datetime()
    case 'read_local_file':
      return deps.docs.readFile((parsed.data as { filename: string }).filename)
  }
}
