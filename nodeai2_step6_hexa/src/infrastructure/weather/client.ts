import type { WeatherClient } from '../../domain/ports.js'

export class WttrWeatherClient implements WeatherClient {
  async getWeather(city: string): Promise<string> {
    const url = `https://wttr.in/${encodeURIComponent(city)}?format=%C+%t+%h+humidité`
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`Météo indisponible pour ${city}`)
    return res.text()
  }
}
