export type ProductStatus = "AVAILABLE" | "OUT_OF_STOCK" | "HIDDEN";

export interface StoreProduct {
  id: string;
  name: string;
  description: string;
  price: string;
  image_url: string;
  /** Units the shop has on hand (blank = not tracked). */
  stock?: number | null;
  /** AVAILABLE (default), OUT_OF_STOCK, or HIDDEN (not shown in the Store Catalog). */
  status?: ProductStatus;
  category?: string; // Food | Fashion | Electronics | Living | Beauty
}

export interface PostSale {
  id: string;
  title: string;
  /** More about the sale (optional). */
  details?: string;
  image_url: string;
  /** When it was posted. */
  date: string;
  /** First and last day shoppers see it: YYYY-MM-DD, Philippine time. */
  starts_at?: string;
  ends_at?: string;
}

export interface DigitalStorefront {
  id: string; // UUID
  /** The account behind the shop (reviews, favourites and chat belong to it). */
  tenant_id?: string;
  shop_name: string; // Official business name
  /** The mall office verified the tenant account (ACTIVE). */
  verified?: boolean;
  unit_id: string; // Physical slot (e.g., "L1-105")
  is_open: boolean; // Real-time toggle
  description: string | null; // Rich text "About Us"
  logo_url: string | null; // URL from Supabase Storage
  gallery_urls: string[]; // Array of gallery image URLs
  category?: string; // Store category (e.g., Fashion, Food & Dining)
  phone?: string | null; // Shop contact number (Profile Settings → Shop)
  opening_hours?: string | null; // e.g. "Mon–Sun 10:00 AM – 9:00 PM"
  products?: StoreProduct[]; // JSON array of products for the storefront
  post_sales?: PostSale[]; // JSON array for Shop Sales posts
  rent_cost?: number; // Monthly rent cost
  avgRating?: number; // Average reputation score
  reviewCount?: number; // Total number of approved reviews
  floor?: string | null; // Floor of the unit ("ground" | "first" | "second")
  /** The approved promo running right now (shown on the directory card). */
  activePromo?: {
    id: string;
    title: string;
    mediaType: "IMAGE" | "VIDEO";
    image: string | null;
    video: string | null;
    endDate: string;
  } | null;
  createdAt?: Date;
  updatedAt?: Date;
}
