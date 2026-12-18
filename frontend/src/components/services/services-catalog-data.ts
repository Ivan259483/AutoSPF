import type { LucideIcon } from 'lucide-react';
import { Crown, Shield, Sparkles, Star, Zap } from 'lucide-react';
import {
    VEHICLE_PRICE_FIELDS,
    findPublishedServiceForPackage,
    getServicePricingEntry,
    type PublishedServicePricingSource,
    type ServiceCatalogCard,
} from '@/lib/service-pricing';

export type VehicleType = 'hatchback' | 'sedan' | 'midsized' | 'suv' | 'pickup' | 'largesuv' | 'highend';

type PriceMap = Record<VehicleType, number | null>;

export type SPFTierKey = 'spf80' | 'spf89' | 'spf99' | 'spf101';

export interface SPFPackageAccents {
    accentFrom: string;
    accentMid: string;
    accentTo: string;
}

export const SPF_TIER_ACCENTS: Record<SPFTierKey, SPFPackageAccents> = {
    spf80: { accentFrom: '#38bdf8', accentMid: '#0ea5e9', accentTo: '#0284c7' },
    spf89: { accentFrom: '#34d399', accentMid: '#10b981', accentTo: '#059669' },
    spf99: { accentFrom: '#fbbf24', accentMid: '#f59e0b', accentTo: '#d97706' },
    spf101: { accentFrom: '#c084fc', accentMid: '#a78bfa', accentTo: '#7c3aed' },
};

const LEGACY_MUTED_ACCENTS = new Set(['#a69f93', '#8a8378', '#746f67']);

export function resolveSPFTierKey(input: {
    key?: string | null;
    label?: string | null;
    tier?: string | null;
}): SPFTierKey | null {
    const haystack = `${input.key || ''} ${input.label || ''}`.toLowerCase();
    if (/spf[\s_-]*101\b/.test(haystack)) return 'spf101';
    if (/spf[\s_-]*99\b/.test(haystack)) return 'spf99';
    if (/spf[\s_-]*89\b/.test(haystack)) return 'spf89';
    if (/spf[\s_-]*80\b/.test(haystack)) return 'spf80';

    const tier = String(input.tier || '').trim().toLowerCase();
    if (tier === 'essential') return 'spf80';
    if (tier === 'advanced') return 'spf89';
    if (tier === 'premium') return 'spf99';
    if (tier === 'flagship' || tier === 'ultimate') return 'spf101';
    return null;
}

export function resolveSPFPackageAccents(
    pkg: Pick<SPFPackage, 'key' | 'label' | 'tier' | 'accentFrom' | 'accentMid' | 'accentTo'>,
): SPFPackageAccents {
    const tierKey = resolveSPFTierKey(pkg);
    const fallback = tierKey ? SPF_TIER_ACCENTS[tierKey] : SPF_TIER_ACCENTS.spf89;
    const from = pkg.accentFrom?.trim();
    const mid = pkg.accentMid?.trim();
    const to = pkg.accentTo?.trim();
    const isMutedOverride =
        (from && LEGACY_MUTED_ACCENTS.has(from.toLowerCase()))
        || (mid && LEGACY_MUTED_ACCENTS.has(mid.toLowerCase()))
        || (to && LEGACY_MUTED_ACCENTS.has(to.toLowerCase()));
    if (isMutedOverride) return fallback;
    return {
        accentFrom: from || fallback.accentFrom,
        accentMid: mid || fallback.accentMid,
        accentTo: to || fallback.accentTo,
    };
}

export interface SPFPackage {
    key: string;
    label: string;
    years: string;
    yearsNum: number;
    badge: string;
    tier: string;
    accentFrom: string;
    accentTo: string;
    accentMid: string;
    prices: PriceMap;
    tintPrices: PriceMap;
    originalPrices?: PriceMap;
    features: string[];
    highlighted: string[];
    popular: boolean;
    flagship: boolean;
    icon: LucideIcon;
    tagline: string;
    addonLabel?: string;
    discountBadge?: string;
}

const emptyPriceMap = (): PriceMap => ({
    hatchback: null,
    sedan: null,
    midsized: null,
    suv: null,
    pickup: null,
    largesuv: null,
    highend: null,
});

export const spfPackages: SPFPackage[] = [
    {
        key: 'spf80',
        label: 'SPF 80',
        years: '3 Years',
        yearsNum: 3,
        badge: 'SPECIAL OFFER',
        tier: 'Essential',
        ...SPF_TIER_ACCENTS.spf80,
        tagline: 'Perfect entry-level protection',
        prices: emptyPriceMap(),
        tintPrices: emptyPriceMap(),
        originalPrices: emptyPriceMap(),
        features: [
            '3 Layers of Graphene Ceramic Coating (Made in Canada)',
            'Graphene Sealant',
            'FREE 1 visit Signature AutoSPF Carwash',
        ],
        highlighted: [],
        popular: false,
        flagship: false,
        icon: Sparkles,
    },
    {
        key: 'spf89',
        label: 'SPF 89',
        years: '5 Years',
        yearsNum: 5,
        badge: 'RECOMMENDED',
        tier: 'Advanced',
        ...SPF_TIER_ACCENTS.spf89,
        tagline: 'Our most chosen package',
        prices: emptyPriceMap(),
        tintPrices: emptyPriceMap(),
        originalPrices: emptyPriceMap(),
        features: [
            '4 Layers of Graphene Ceramic Coating (Made in Canada)',
            'Graphene Sealant',
            'FREE 1 visit Reboost / Maintenance (Save ₱1,500)',
        ],
        highlighted: ['4 Layers'],
        popular: true,
        flagship: false,
        icon: Shield,
    },
    {
        key: 'spf99',
        label: 'SPF 99',
        years: '10 Years',
        yearsNum: 10,
        badge: 'PREMIUM',
        tier: 'Premium',
        ...SPF_TIER_ACCENTS.spf99,
        tagline: 'Maximum protection, best price-to-value',
        prices: emptyPriceMap(),
        tintPrices: emptyPriceMap(),
        originalPrices: emptyPriceMap(),
        features: [
            '4 Layers of SONAX Profiline CC EVO (Made in Germany)',
            'FREE Full Recoat After 5 Years',
            'FREE 2 visits Reboost / Maintenance (Save ₱3,000)',
        ],
        highlighted: ['SONAX Profiline CC EVO', 'Full Recoat'],
        popular: false,
        flagship: false,
        icon: Star,
    },
    {
        key: 'spf101',
        label: 'SPF 101',
        years: '10 Years',
        yearsNum: 10,
        badge: 'ALL-IN PACKAGE',
        tier: 'Flagship',
        ...SPF_TIER_ACCENTS.spf101,
        tagline: 'The complete transformation experience',
        prices: emptyPriceMap(),
        tintPrices: emptyPriceMap(),
        originalPrices: emptyPriceMap(),
        features: [
            'PPF installation on specified areas: Hood, Front Bumper, Stepsills, Door Bowls, Side Mirrors, Headlight & Taillight',
            '4 Layers of SONAX Profiline CC EVO (Made in Germany)',
            'FREE 5 visits Reboost / Maintenance (Save ₱7,500)',
            'FREE Full Recoat After 5 Years',
            'Nano Ceramic Window Tint (Full Wrap — Any Shades)',
            'FREE Undercoating / Rust Proofing (Save ₱14,000)',
        ],
        highlighted: ['PPF', 'SONAX', 'Nano Ceramic Window Tint', 'Undercoating'],
        popular: false,
        flagship: true,
        icon: Crown,
    },
];

export const CATALOG_ICON_KEYS = {
    sparkles: Sparkles,
    shield: Shield,
    star: Star,
    crown: Crown,
    zap: Zap,
} as const;

export function applyCatalogCardToPackage(pkg: SPFPackage, card: ServiceCatalogCard | null | undefined): SPFPackage {
    if (!card || typeof card !== 'object') return pkg;

    const iconKey =
        card.iconKey && card.iconKey in CATALOG_ICON_KEYS ? (card.iconKey as keyof typeof CATALOG_ICON_KEYS) : null;
    const NextIcon = iconKey ? CATALOG_ICON_KEYS[iconKey] : pkg.icon;

    const next: SPFPackage = {
        ...pkg,
        icon: NextIcon,
    };

    if (card.badge != null && String(card.badge).trim() !== '') next.badge = String(card.badge).trim();
    if (card.warrantyLabel != null && String(card.warrantyLabel).trim() !== '') next.years = String(card.warrantyLabel).trim();
    if (card.tagline != null && String(card.tagline).trim() !== '') next.tagline = String(card.tagline).trim();
    if (card.tierLabel != null && String(card.tierLabel).trim() !== '') next.tier = String(card.tierLabel).trim();
    if (Array.isArray(card.features) && card.features.length > 0) {
        next.features = card.features.map((f) => String(f).trim()).filter(Boolean);
    }
    if (Array.isArray(card.highlighted) && card.highlighted.length > 0) {
        next.highlighted = card.highlighted.map((f) => String(f).trim()).filter(Boolean);
    }
    if (card.addonLabel != null && String(card.addonLabel).trim() !== '') {
        next.addonLabel = String(card.addonLabel).trim();
    }
    if (card.discountBadge != null && String(card.discountBadge).trim() !== '') {
        next.discountBadge = String(card.discountBadge).trim();
    }
    if (card.accentFrom != null && String(card.accentFrom).trim() !== '') next.accentFrom = String(card.accentFrom).trim();
    if (card.accentTo != null && String(card.accentTo).trim() !== '') next.accentTo = String(card.accentTo).trim();
    if (card.accentMid != null && String(card.accentMid).trim() !== '') next.accentMid = String(card.accentMid).trim();
    if (typeof card.popular === 'boolean') next.popular = card.popular;
    if (typeof card.flagship === 'boolean') next.flagship = card.flagship;
    return next;
}

export function mergePublishedPricingIntoPackages(
    packages: SPFPackage[],
    services: PublishedServicePricingSource[],
): SPFPackage[] {
    return packages.map((pkg) => {
        const service = findPublishedServiceForPackage(services, pkg.key, pkg.label);
        if (!service) return pkg;

        const prices = { ...pkg.prices };
        const tintPrices = { ...pkg.tintPrices };
        const originalPrices: PriceMap = {
            hatchback: null,
            sedan: null,
            midsized: null,
            suv: null,
            pickup: null,
            largesuv: null,
            highend: null,
            ...(pkg.originalPrices || {}),
        };

        VEHICLE_PRICE_FIELDS.forEach(({ publicKey }) => {
            const entry = getServicePricingEntry(service, publicKey);
            prices[publicKey] = entry.base;
            tintPrices[publicKey] = entry.addon;
            originalPrices[publicKey] = entry.original;
        });

        const withPricing = { ...pkg, prices, tintPrices, originalPrices };
        return applyCatalogCardToPackage(withPricing, service.catalogCard);
    });
}
