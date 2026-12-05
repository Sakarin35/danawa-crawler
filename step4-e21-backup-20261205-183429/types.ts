export type ComponentType = "cpu" | "motherboard" | "memory" | "storage" | "vga" | "power" | "case" | "cooler"

export interface ProductListItem {
  name: string
  price: number
  image: string
  url: string
}

export interface ProductDetails {
  specs: string
  description: string
}

export interface ComponentData {
  id?: string
  name: string
  price: number
  image: string
  originalImage?: string
  description?: string
  specs?: string
  url?: string
  category: ComponentType
  createdAt: Date
  backgroundRemoved?: boolean
  processingError?: string
}
