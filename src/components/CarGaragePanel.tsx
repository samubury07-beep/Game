import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Car,
  Check,
  Coins,
  Disc,
  Flame,
  Lock,
  Palette,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  User,
} from 'lucide-react';
import {
  ANIMAL_CHARACTERS,
  CAR_BODY_COLORS,
  CAR_DECALS,
  CAR_MODELS,
  CAR_PAINT_FINISHES,
  CAR_RARITY_META,
  CAR_SPOILERS,
  CAR_TRAILS,
  CAR_WHEELS,
  CarConfig,
  CarDecalId,
  CarModelDef,
  CarModelId,
  CarPaintFinish,
  CarSpoilerId,
  CarWheelId,
  CharacterSkin,
  DEFAULT_CAR_CONFIG,
  getAnimalDef,
  getCarModelDef,
  normalizeCarConfig,
} from '../shared/types.ts';
import { useAnimalThumbnail, useCarThumbnail } from '../game/studioThumbnails.ts';
import { CarStudio3D } from './CarStudio3D.tsx';

type GarageCategory = 'car' | 'driver' | 'color' | 'wheels' | 'style';

interface CarGaragePanelProps {
  carConfig?: CarConfig;
  skin?: CharacterSkin;
  coins?: number;
  unlockedCosmetics?: string[];
  onSaveCar: (car: CarConfig) => Promise<void>;
  onUpdateSkin?: (skin: CharacterSkin) => Promise<void>;
  onUnlockItem?: (itemId: string) => Promise<void>;
  onClose?: () => void;
  title?: string;
}

const GARAGE_CATEGORIES: {
  id: GarageCategory;
  label: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'car', label: 'Auto', icon: Car },
  { id: 'driver', label: 'Pilota', icon: User },
  { id: 'color', label: 'Colore', icon: Palette },
  { id: 'wheels', label: 'Ruote', icon: Disc },
  { id: 'style', label: 'Stile', icon: Sparkles },
];

const StatDotsCell = React.memo(function StatDotsCell({
  label,
  value,
  dotColor,
}: {
  label: string;
  value: number;
  dotColor: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs compact-h:text-[10px]">
      <span className="font-bold text-sky-100/90 truncate">{label}</span>
      <div className="flex items-center gap-1 compact-h:gap-0.5 shrink-0">
        {[1, 2, 3, 4, 5].map((dot) => (
          <span
            key={dot}
            className="w-2 h-2 sm:w-2.5 sm:h-2.5 compact-h:w-1.5 compact-h:h-1.5 rounded-full border border-[#07153D]"
            style={{
              backgroundColor: dot <= value ? dotColor : 'rgba(15, 23, 42, 0.7)',
              boxShadow: dot <= value ? `0 0 6px ${dotColor}80` : 'none',
            }}
          />
        ))}
      </div>
    </div>
  );
});

const CarThumbnailImg = React.memo(function CarThumbnailImg({
  modelId,
  bodyColor,
  paintFinish,
  extra,
  className = 'w-20 h-12 object-contain',
}: {
  modelId: CarModelId;
  bodyColor: string;
  paintFinish: CarPaintFinish;
  extra?: Partial<CarConfig>;
  className?: string;
}) {
  const thumb = useCarThumbnail(modelId, bodyColor, paintFinish, extra);
  if (!thumb) {
    return (
      <div className={`${className} flex items-center justify-center`}>
        <Car className="w-6 h-6 text-sky-200/70" />
      </div>
    );
  }
  return <img src={thumb} alt={modelId} className={className} draggable={false} />;
});

const DriverThumbnailImg = React.memo(function DriverThumbnailImg({
  characterId,
  accentColor,
  name,
  className = 'w-14 h-14 object-contain',
}: {
  characterId: string;
  accentColor: string;
  name: string;
  className?: string;
}) {
  const thumb = useAnimalThumbnail(characterId);
  if (!thumb) {
    return (
      <div
        className={`${className} rounded-xl flex items-center justify-center font-display text-xs font-extrabold text-white`}
        style={{ backgroundColor: `${accentColor}44` }}
      >
        {name.slice(0, 2).toUpperCase()}
      </div>
    );
  }
  return <img src={thumb} alt={name} className={className} draggable={false} />;
});

const WheelPreviewSvg = React.memo(function WheelPreviewSvg({
  wheelId,
  rimColor,
}: {
  wheelId: CarWheelId;
  rimColor: string;
}) {
  return (
    <svg viewBox="0 0 48 48" className="w-10 h-10 sm:w-11 sm:h-11 drop-shadow">
      {wheelId === 'truck' &&
        Array.from({ length: 10 }).map((_, idx) => {
          const ang = (idx / 10) * Math.PI * 2;
          return (
            <rect
              key={idx}
              x={22}
              y={1}
              width="4"
              height="4"
              rx="1"
              fill="#0F172A"
              transform={`rotate(${(ang * 180) / Math.PI} 24 24)`}
            />
          );
        })}

      <circle
        cx="24"
        cy="24"
        r={wheelId === 'truck' ? 20 : 19}
        fill={wheelId === 'dark' ? '#090D16' : '#1E293B'}
        stroke="#0F172A"
        strokeWidth="2.6"
      />

      <circle
        cx="24"
        cy="24"
        r={wheelId === 'future' ? 14 : wheelId === 'truck' ? 11.2 : 13.2}
        fill={wheelId === 'future' || wheelId === 'dark' ? '#0F172A' : '#334155'}
        stroke={rimColor}
        strokeWidth={wheelId === 'future' ? '2.6' : '2.2'}
      />

      {wheelId === 'racing' &&
        Array.from({ length: 5 }).map((_, idx) => {
          const deg = idx * 72;
          return (
            <g key={idx} transform={`rotate(${deg} 24 24)`}>
              <line x1="24" y1="24" x2="20" y2="11.5" stroke={rimColor} strokeWidth="2.1" strokeLinecap="round" />
              <line x1="24" y1="24" x2="28" y2="11.5" stroke={rimColor} strokeWidth="2.1" strokeLinecap="round" />
            </g>
          );
        })}

      {wheelId === 'default' && (
        <>
          {Array.from({ length: 6 }).map((_, idx) => {
            const ang = (idx / 6) * Math.PI * 2;
            return (
              <line
                key={idx}
                x1="24"
                y1="24"
                x2={24 + Math.cos(ang) * 12.2}
                y2={24 + Math.sin(ang) * 12.2}
                stroke={rimColor}
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            );
          })}
          <circle cx="24" cy="24" r="6.8" fill="none" stroke="#E2E8F0" strokeWidth="1.4" />
        </>
      )}

      {wheelId === 'truck' && (
        <>
          {Array.from({ length: 5 }).map((_, idx) => {
            const ang = (idx / 5) * Math.PI * 2;
            return (
              <line
                key={idx}
                x1="24"
                y1="24"
                x2={24 + Math.cos(ang) * 10.6}
                y2={24 + Math.sin(ang) * 10.6}
                stroke={rimColor}
                strokeWidth="3.3"
                strokeLinecap="round"
              />
            );
          })}
          {Array.from({ length: 8 }).map((_, idx) => {
            const ang = (idx / 8) * Math.PI * 2;
            return (
              <circle
                key={`b${idx}`}
                cx={24 + Math.cos(ang) * 12.4}
                cy={24 + Math.sin(ang) * 12.4}
                r="1.2"
                fill="#E2E8F0"
              />
            );
          })}
        </>
      )}

      {wheelId === 'future' && (
        <>
          {Array.from({ length: 7 }).map((_, idx) => {
            const deg = idx * (360 / 7);
            return (
              <path
                key={idx}
                d="M24 24 Q28 17 31 12"
                fill="none"
                stroke={rimColor}
                strokeWidth="2.4"
                strokeLinecap="round"
                transform={`rotate(${deg} 24 24)`}
              />
            );
          })}
          <circle cx="24" cy="24" r="5.5" fill="none" stroke={rimColor} strokeWidth="1.8" />
        </>
      )}

      {wheelId === 'dark' &&
        Array.from({ length: 9 }).map((_, idx) => {
          const ang = (idx / 9) * Math.PI * 2;
          return (
            <line
              key={idx}
              x1="24"
              y1="24"
              x2={24 + Math.cos(ang) * 12.2}
              y2={24 + Math.sin(ang) * 12.2}
              stroke={rimColor}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          );
        })}

      <circle
        cx="24"
        cy="24"
        r="3.4"
        fill={wheelId === 'racing' ? '#EF4444' : wheelId === 'dark' ? '#1E293B' : '#F8FAFC'}
        stroke="#0F172A"
        strokeWidth="1.2"
      />
    </svg>
  );
});

const SpoilerPreviewSvg = React.memo(function SpoilerPreviewSvg({
  spoilerId,
}: {
  spoilerId: CarSpoilerId;
}) {
  if (spoilerId === 'none') {
    return (
      <div className="w-9 h-9 rounded-full border-2 border-dashed border-white/45 flex items-center justify-center text-[10px] font-extrabold text-white/75">
        OFF
      </div>
    );
  }
  return (
    <svg viewBox="0 0 64 42" className="w-12 h-8 drop-shadow">
      <rect x="20" y="20" width="6" height="16" rx="2" fill="#334155" stroke="#0F172A" strokeWidth="2" />
      <rect x="38" y="20" width="6" height="16" rx="2" fill="#334155" stroke="#0F172A" strokeWidth="2" />
      <path
        d={
          spoilerId === 'street'
            ? 'M12 17 L52 17 L50 22 L14 22 Z'
            : spoilerId === 'gt_wing'
              ? 'M6 12 L58 12 L54 20 L10 20 Z'
              : 'M6 8 L58 8 L55 14 L9 14 Z'
        }
        fill={spoilerId === 'street' ? '#E2E8F0' : spoilerId === 'gt_wing' ? '#EF4444' : '#38BDF8'}
        stroke="#0F172A"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      {spoilerId === 'turbo_blade' && (
        <rect x="10" y="17" width="44" height="5" rx="2" fill="#FACC15" stroke="#0F172A" strokeWidth="1.8" />
      )}
    </svg>
  );
});

const DecalPreviewSvg = React.memo(function DecalPreviewSvg({
  decalId,
}: {
  decalId: CarDecalId;
}) {
  if (decalId === 'none') {
    return (
      <div className="w-9 h-9 rounded-xl border-2 border-dashed border-white/45 flex items-center justify-center text-[9px] font-extrabold text-white/75">
        PULITA
      </div>
    );
  }
  return (
    <svg viewBox="0 0 48 48" className="w-10 h-10 drop-shadow">
      <rect x="4" y="4" width="40" height="40" rx="9" fill="#1E293B" stroke="#F8FAFC" strokeWidth="2" />
      {decalId === 'stripes' && (
        <>
          <rect x="14" y="6" width="7" height="36" fill="#FFFFFF" />
          <rect x="27" y="6" width="7" height="36" fill="#FACC15" />
        </>
      )}
      {decalId === 'flames' && (
        <path
          d="M24 8 C28 16 36 18 35 28 C34 36 28 40 24 40 C17 40 13 34 14 27 C15 21 20 19 20 14 Z"
          fill="#F97316"
          stroke="#FACC15"
          strokeWidth="2"
        />
      )}
      {decalId === 'bolt' && (
        <polygon points="27,7 14,26 23,26 20,41 34,21 25,21" fill="#FACC15" stroke="#FFFFFF" strokeWidth="1.5" />
      )}
      {decalId === 'checkers' && (
        <g>
          <rect x="10" y="10" width="9" height="9" fill="#FFF" />
          <rect x="19" y="19" width="9" height="9" fill="#FFF" />
          <rect x="28" y="10" width="9" height="9" fill="#FFF" />
          <rect x="10" y="28" width="9" height="9" fill="#FFF" />
          <rect x="28" y="28" width="9" height="9" fill="#FFF" />
        </g>
      )}
      {decalId === 'star' && (
        <polygon
          points="24,8 28.5,18 39,19.5 31.2,26.8 33.2,37.5 24,32.2 14.8,37.5 16.8,26.8 9,19.5 19.5,18"
          fill="#FACC15"
          stroke="#FFFFFF"
          strokeWidth="1.6"
        />
      )}
    </svg>
  );
});

function SectionHeading({ label }: { label: string }) {
  return (
    <h3 className="font-display text-[11px] sm:text-xs font-extrabold uppercase tracking-wider text-sky-200/90 px-0.5 mb-1.5">
      {label}
    </h3>
  );
}

const CarGridCard = React.memo(function CarGridCard({
  model,
  isSelected,
  isEquipped,
  isOwned,
  onSelect,
}: {
  model: CarModelDef;
  isSelected: boolean;
  isEquipped: boolean;
  isOwned: boolean;
  onSelect: () => void;
}) {
  const rarityMeta = CAR_RARITY_META[model.rarity];
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`relative min-h-[86px] sm:min-h-[96px] compact-h:min-h-[72px] rounded-xl p-2 compact-h:p-1.5 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
        isSelected
          ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white shadow-[0_0_14px_rgba(250,204,21,0.35)]'
          : isOwned
            ? 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
            : 'bg-[#051033]/85 hover:bg-[#081A52] text-slate-300 ring-1 ring-white/15'
      }`}
    >
      {isEquipped ? (
        <span
          className="absolute top-1.5 right-1.5 w-5 h-5 rounded-md bg-emerald-500 flex items-center justify-center shadow"
          title="Equipaggiata"
        >
          <Check className="w-3 h-3 text-white stroke-[3]" />
        </span>
      ) : !isOwned ? (
        <span
          className="absolute top-1.5 right-1.5 w-5 h-5 rounded-md bg-slate-950/90 border border-amber-300/80 flex items-center justify-center shadow"
          title="Bloccata"
        >
          <Lock className="w-3 h-3 text-amber-300" />
        </span>
      ) : null}

      <span
        className="self-start text-[8px] sm:text-[9px] font-display font-extrabold uppercase tracking-wide"
        style={{ color: rarityMeta.border }}
      >
        {rarityMeta.label}
      </span>

      <div className={`flex items-center justify-center my-0.5 ${!isOwned ? 'opacity-55 grayscale-[25%]' : ''}`}>
        <CarThumbnailImg
          modelId={model.id}
          bodyColor={model.accentColor}
          paintFinish="gloss"
          className="w-20 h-11 sm:w-24 sm:h-12 compact-h:w-16 compact-h:h-9 object-contain drop-shadow-[0_3px_6px_rgba(0,0,0,0.45)]"
        />
      </div>

      <p className="font-display text-[11px] sm:text-xs compact-h:text-[10px] font-extrabold leading-tight truncate w-full">
        {model.name}
      </p>
    </button>
  );
});

const DriverGridCard = React.memo(function DriverGridCard({
  animal,
  isSelected,
  isEquipped,
  isOwned,
  onSelect,
}: {
  animal: (typeof ANIMAL_CHARACTERS)[number];
  isSelected: boolean;
  isEquipped: boolean;
  isOwned: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`relative min-h-[86px] sm:min-h-[96px] compact-h:min-h-[72px] rounded-xl p-2 compact-h:p-1.5 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
        isSelected
          ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white shadow-[0_0_14px_rgba(250,204,21,0.35)]'
          : isOwned
            ? 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
            : 'bg-[#051033]/85 hover:bg-[#081A52] text-slate-300 ring-1 ring-white/15'
      }`}
    >
      {isEquipped ? (
        <span
          className="absolute top-1.5 right-1.5 w-5 h-5 rounded-md bg-emerald-500 flex items-center justify-center shadow"
          title="Equipaggiato"
        >
          <Check className="w-3 h-3 text-white stroke-[3]" />
        </span>
      ) : !isOwned ? (
        <span
          className="absolute top-1.5 right-1.5 w-5 h-5 rounded-md bg-slate-950/90 border border-amber-300/80 flex items-center justify-center shadow"
          title="Bloccato"
        >
          <Lock className="w-3 h-3 text-amber-300" />
        </span>
      ) : null}

      <div className={`pt-1 flex items-center justify-center ${!isOwned ? 'opacity-55' : ''}`}>
        <DriverThumbnailImg
          characterId={animal.id}
          accentColor={animal.accentColor}
          name={animal.name}
          className="w-12 h-12 sm:w-14 sm:h-14 compact-h:w-10 compact-h:h-10 object-contain drop-shadow-[0_3px_6px_rgba(0,0,0,0.45)]"
        />
      </div>

      <p className="font-display text-[11px] sm:text-xs compact-h:text-[10px] font-extrabold leading-tight truncate w-full">
        {animal.name.split(' ')[0]}
      </p>
    </button>
  );
});

const CarGaragePanelInner: React.FC<CarGaragePanelProps> = ({
  carConfig,
  skin,
  coins,
  unlockedCosmetics = [],
  onSaveCar,
  onUpdateSkin,
  onUnlockItem,
  onClose,
  title = 'GARAGE',
}) => {
  const savedNormalized = normalizeCarConfig(carConfig || DEFAULT_CAR_CONFIG);
  const [draft, setDraft] = useState<CarConfig>(savedNormalized);
  const [previewLockedCarId, setPreviewLockedCarId] = useState<CarModelId | null>(null);
  const [previewLockedDriverId, setPreviewLockedDriverId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<GarageCategory>('car');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setDraft(normalizeCarConfig(carConfig || DEFAULT_CAR_CONFIG));
  }, [
    carConfig?.modelId,
    carConfig?.bodyColor,
    carConfig?.paintFinish,
    carConfig?.wheelId,
    carConfig?.rimColor,
    carConfig?.spoilerId,
    carConfig?.decalId,
    carConfig?.trailId,
  ]);

  const savedSkin: CharacterSkin = skin || { characterId: 'fox', bodyColor: '#F97316' };
  const unlockedSet = new Set(unlockedCosmetics);

  const isCarOwned = (model: CarModelDef) =>
    model.price === 0 || unlockedSet.has(model.id);

  const isDriverOwned = (animalId: string, price: number) =>
    price === 0 || unlockedSet.has(animalId);

  const previewCarModel = getCarModelDef(previewLockedCarId ?? draft.modelId);
  const previewCarOwned = isCarOwned(previewCarModel);

  const previewDriverDef = getAnimalDef(previewLockedDriverId ?? savedSkin.characterId);
  const previewDriverOwned = isDriverOwned(previewDriverDef.id, previewDriverDef.price);

  const displayCarConfig: CarConfig = {
    ...draft,
    modelId: previewCarModel.id,
  };

  const displaySkin: CharacterSkin = {
    characterId: previewDriverDef.id,
    bodyColor: previewDriverDef.accentColor,
  };

  const showToastNotice = (text: string) => {
    setNotice(text);
    window.setTimeout(() => {
      setNotice((cur) => (cur === text ? '' : cur));
    }, 1500);
  };

  const autoSaveCar = async (next: CarConfig) => {
    setDraft(next);
    setSaving(true);
    setErrorMsg('');
    try {
      await onSaveCar(next);
      showToastNotice('Salvato');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore salvataggio');
    } finally {
      setSaving(false);
    }
  };

  const handleSelectCarModel = (model: CarModelDef) => {
    setErrorMsg('');
    if (!isCarOwned(model)) {
      setPreviewLockedCarId(model.id);
      return;
    }
    setPreviewLockedCarId(null);
    void autoSaveCar({ ...draft, modelId: model.id });
  };

  const handleSelectDriver = async (animalId: string) => {
    setErrorMsg('');
    const def = getAnimalDef(animalId);
    if (!isDriverOwned(def.id, def.price)) {
      setPreviewLockedDriverId(def.id);
      return;
    }
    setPreviewLockedDriverId(null);
    if (!onUpdateSkin) return;
    setSaving(true);
    try {
      await onUpdateSkin({ characterId: def.id, bodyColor: def.accentColor });
      showToastNotice(`${def.name.split(' ')[0]} equipaggiato`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore salvataggio');
    } finally {
      setSaving(false);
    }
  };

  const lockedPurchaseCandidate:
    | { kind: 'car'; id: CarModelId; name: string; price: number }
    | { kind: 'driver'; id: string; name: string; price: number }
    | null =
    activeCategory === 'driver'
      ? !previewDriverOwned
        ? {
            kind: 'driver',
            id: previewDriverDef.id,
            name: previewDriverDef.name,
            price: previewDriverDef.price,
          }
        : !previewCarOwned
          ? {
              kind: 'car',
              id: previewCarModel.id,
              name: previewCarModel.name,
              price: previewCarModel.price,
            }
          : null
      : !previewCarOwned
        ? {
            kind: 'car',
            id: previewCarModel.id,
            name: previewCarModel.name,
            price: previewCarModel.price,
          }
        : !previewDriverOwned
          ? {
              kind: 'driver',
              id: previewDriverDef.id,
              name: previewDriverDef.name,
              price: previewDriverDef.price,
            }
          : null;

  const handleBuyCandidate = async () => {
    if (!lockedPurchaseCandidate || !onUnlockItem) return;
    setErrorMsg('');
    if (coins !== undefined && coins < lockedPurchaseCandidate.price) {
      setErrorMsg(`Servono ${lockedPurchaseCandidate.price} monete!`);
      return;
    }
    setSaving(true);
    try {
      await onUnlockItem(lockedPurchaseCandidate.id);
      if (lockedPurchaseCandidate.kind === 'car') {
        const nextCar = { ...draft, modelId: lockedPurchaseCandidate.id };
        setPreviewLockedCarId(null);
        setDraft(nextCar);
        await onSaveCar(nextCar);
      } else if (onUpdateSkin) {
        const def = getAnimalDef(lockedPurchaseCandidate.id);
        setPreviewLockedDriverId(null);
        await onUpdateSkin({ characterId: def.id, bodyColor: def.accentColor });
      }
      showToastNotice(`${lockedPurchaseCandidate.name} sbloccato!`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore acquisto');
    } finally {
      setSaving(false);
    }
  };

  const resetCar = () => {
    setPreviewLockedCarId(null);
    void autoSaveCar(DEFAULT_CAR_CONFIG);
  };

  const rarityMeta = CAR_RARITY_META[previewCarModel.rarity];
  const visibleCategories = GARAGE_CATEGORIES.filter(
    (c) => c.id !== 'driver' || Boolean(onUpdateSkin),
  );

  return (
    <div className="h-full w-full flex flex-col bg-gradient-to-br from-[#1D4ED8] via-[#12369A] to-[#081A52] text-white overflow-hidden select-none">
      {/* TOP BAR (NO top-right X close button) */}
      <header className="shrink-0 pt-safe px-3 sm:px-6 pt-2 compact-h:pt-1 pb-1.5 compact-h:pb-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="game-btn game-btn-red w-10 h-10 sm:w-11 sm:h-11 compact-h:w-9 compact-h:h-8 rounded-xl flex items-center justify-center shrink-0"
              aria-label="Indietro"
            >
              <ArrowLeft className="w-5 h-5 compact-h:w-4 compact-h:h-4 stroke-[3]" />
            </button>
          )}

          <div className="-skew-x-6 bg-[#06184D]/90 border-2 border-[#38BDF8] px-3 sm:px-4 compact-h:px-2.5 py-1 compact-h:py-0.5 rounded-lg shadow shrink-0">
            <h2 className="font-display text-sm sm:text-lg compact-h:text-sm font-extrabold uppercase tracking-wider text-white">
              {title}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={resetCar}
            className="game-btn game-btn-blue px-2.5 sm:px-3 h-9 sm:h-10 compact-h:h-8 rounded-xl font-display text-xs font-extrabold uppercase text-stroke-sm flex items-center gap-1.5"
            title="Ripristina configurazione base"
          >
            <RotateCcw className="w-4 h-4 compact-h:w-3.5 compact-h:h-3.5" />
            <span className="hidden sm:inline">Reset</span>
          </button>

          {coins !== undefined && (
            <div className="game-badge-dark rounded-full px-3 h-9 sm:h-10 compact-h:h-8 flex items-center gap-1.5 font-mono-num text-xs sm:text-sm compact-h:text-xs font-extrabold">
              <Coins className="w-4 h-4 compact-h:w-3.5 compact-h:h-3.5 text-amber-400 shrink-0" />
              <span>{coins}</span>
            </div>
          )}
        </div>
      </header>

      {/* CLASSIC OPEN GARAGE LAYOUT:
          - Landscape/Desktop (sm+): Left/Center 3D Car + Stats Underneath | Right Open Customization Controls (NO giant card)
          - Narrow Portrait Android (<sm): Top 3D Car + Stats Underneath | Bottom Open Customization Controls */}
      <div className="flex-1 min-h-0 flex flex-col sm:flex-row items-stretch gap-2 sm:gap-4 compact-h:gap-2.5 px-2.5 sm:px-6 pb-safe pb-2 sm:pb-4 compact-h:pb-1.5 overflow-hidden">
        {/* CENTER/LEFT: 3D CAR PREVIEW + COMPACT STATS DIRECTLY UNDERNEATH */}
        <section className="flex-1 min-w-0 min-h-0 flex flex-col justify-between gap-1.5 sm:gap-2.5 compact-h:gap-1">
          <div className="relative flex-1 min-h-[110px] sm:min-h-[130px] [@media(min-height:620px)]:min-h-[220px] compact-h:min-h-[100px] rounded-2xl overflow-hidden">
            <CarStudio3D
              carConfig={displayCarConfig}
              skin={displaySkin}
              previewMotion={activeCategory === 'style'}
            />

            {(saving || notice || errorMsg) && (
              <div className="pointer-events-none absolute top-2 left-2 z-20">
                {errorMsg ? (
                  <div className="px-2.5 py-1 rounded-lg bg-rose-600 border-2 border-white font-display text-[11px] font-extrabold text-white shadow-lg">
                    {errorMsg}
                  </div>
                ) : (
                  <div className="px-2.5 py-1 rounded-lg bg-emerald-500 border-2 border-white font-display text-[11px] font-extrabold text-[#052e16] flex items-center gap-1 shadow-lg">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                    <span>{saving ? 'Salvataggio...' : notice}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* COMPACT CAR INFO + 1-5 DOT STATS DIRECTLY UNDER THE 3D CAR */}
          <div className="shrink-0 mx-auto w-full max-w-xl rounded-2xl bg-[#06133A]/90 border border-[#38BDF8]/40 px-3 sm:px-4 compact-h:px-2.5 py-2 sm:py-2.5 compact-h:py-1.5 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 compact-h:pb-1 mb-1.5 compact-h:mb-1 border-b border-white/10">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-display text-sm sm:text-base compact-h:text-xs font-extrabold uppercase tracking-wide text-white truncate">
                  {previewCarModel.name}
                </span>
                <span
                  className="px-2 py-0.5 rounded-md font-display text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wide shrink-0"
                  style={{
                    backgroundColor: rarityMeta.bg,
                    color: rarityMeta.text,
                    border: `1.5px solid ${rarityMeta.border}`,
                    boxShadow: `0 0 8px ${rarityMeta.glow}`,
                  }}
                >
                  {rarityMeta.label}
                </span>
                {!previewCarOwned && (
                  <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                )}
              </div>

              {lockedPurchaseCandidate && (
                <button
                  type="button"
                  disabled={saving || !onUnlockItem}
                  onClick={() => void handleBuyCandidate()}
                  className="game-btn game-btn-yellow px-3 py-1.5 compact-h:py-1 rounded-xl font-display text-xs compact-h:text-[11px] font-extrabold uppercase text-stroke-sm flex items-center gap-1.5 disabled:opacity-60 shrink-0"
                >
                  <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                  <span>Acquista · {lockedPurchaseCandidate.price}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 compact-h:gap-x-3 gap-y-1 compact-h:gap-y-0.5">
              <StatDotsCell label="Velocità" value={previewCarModel.stats.speed} dotColor="#FACC15" />
              <StatDotsCell label="Tenuta" value={previewCarModel.stats.grip} dotColor="#4ADE80" />
              <StatDotsCell label="Difficoltà" value={previewCarModel.stats.difficulty} dotColor="#FB7185" />
              <StatDotsCell label="Accelerazione" value={previewCarModel.stats.acceleration} dotColor="#38BDF8" />
            </div>
          </div>
        </section>

        {/* RIGHT SIDE: CLEAN CUSTOMIZATION TABS & GRID WITHOUT GIANT CARD CONTAINER */}
        <aside className="h-[46%] sm:h-auto sm:w-[305px] md:w-[365px] lg:w-[430px] shrink-0 flex flex-col min-h-0">
          {/* CATEGORY TABS */}
          <nav
            aria-label="Categorie personalizzazione Garage"
            className="shrink-0 grid grid-cols-5 gap-1.5 pb-2 compact-h:pb-1.5"
            style={{
              gridTemplateColumns: `repeat(${visibleCategories.length}, minmax(0, 1fr))`,
            }}
          >
            {visibleCategories.map((cat) => {
              const Icon = cat.icon;
              const active = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id)}
                  className={`min-h-[40px] sm:min-h-[44px] compact-h:min-h-[34px] rounded-xl px-1 py-1.5 compact-h:py-1 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 transition-transform active:scale-95 whitespace-nowrap ${
                    active
                      ? 'bg-gradient-to-b from-amber-300 to-amber-500 text-[#07153D] shadow-[0_3px_0_#B45309] ring-2 ring-white/80'
                      : 'bg-[#081A52]/80 hover:bg-[#102C7A] text-sky-100 border border-[#38BDF8]/30'
                  }`}
                >
                  <Icon className="w-4 h-4 compact-h:w-3.5 compact-h:h-3.5 shrink-0" />
                  <span className="font-display text-[9px] min-[380px]:text-[10px] sm:text-[11px] font-extrabold uppercase leading-none">
                    {cat.label}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* OPEN SCROLLABLE OPTIONS GRID */}
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar pr-0.5 space-y-3">
            {activeCategory === 'car' && (
              <div className="grid grid-cols-3 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {CAR_MODELS.map((m) => (
                  <CarGridCard
                    key={m.id}
                    model={m}
                    isSelected={previewCarModel.id === m.id}
                    isEquipped={draft.modelId === m.id && !previewLockedCarId}
                    isOwned={isCarOwned(m)}
                    onSelect={() => handleSelectCarModel(m)}
                  />
                ))}
              </div>
            )}

            {activeCategory === 'driver' && (
              <div className="grid grid-cols-3 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {ANIMAL_CHARACTERS.map((a) => (
                  <DriverGridCard
                    key={a.id}
                    animal={a}
                    isSelected={previewDriverDef.id === a.id}
                    isEquipped={savedSkin.characterId === a.id && !previewLockedDriverId}
                    isOwned={isDriverOwned(a.id, a.price)}
                    onSelect={() => void handleSelectDriver(a.id)}
                  />
                ))}
              </div>
            )}

            {activeCategory === 'color' && (
              <>
                <div>
                  <SectionHeading label="Colore Carrozzeria" />
                  <div className="grid grid-cols-4 sm:grid-cols-3 md:grid-cols-4 gap-2">
                    {CAR_BODY_COLORS.map((c) => {
                      const active = draft.bodyColor.toUpperCase() === c.hex.toUpperCase();
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => void autoSaveCar({ ...draft, bodyColor: c.hex })}
                          className={`relative min-h-[72px] rounded-xl p-1.5 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
                            active
                              ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white'
                              : 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
                          }`}
                        >
                          {active && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-md bg-emerald-500 flex items-center justify-center shadow">
                              <Check className="w-3 h-3 text-white stroke-[3]" />
                            </span>
                          )}
                          <span
                            className="w-9 h-9 rounded-xl border-2 border-[#07153D] shadow-inner relative overflow-hidden"
                            style={{ background: c.swatch || c.hex }}
                          >
                            <span className="absolute inset-x-0 top-0 h-3 bg-white/25" />
                          </span>
                          <span className="font-display text-[9px] sm:text-[10px] font-extrabold leading-tight truncate w-full">
                            {c.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <SectionHeading label="Finitura Vernice" />
                  <div className="grid grid-cols-3 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {CAR_PAINT_FINISHES.map((fin) => {
                      const active = draft.paintFinish === fin.id;
                      return (
                        <button
                          key={fin.id}
                          type="button"
                          onClick={() => void autoSaveCar({ ...draft, paintFinish: fin.id })}
                          className={`relative min-h-[74px] rounded-xl p-2 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
                            active
                              ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white'
                              : 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
                          }`}
                        >
                          {active && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-md bg-emerald-500 flex items-center justify-center shadow">
                              <Check className="w-3 h-3 text-white stroke-[3]" />
                            </span>
                          )}
                          <span
                            className="w-10 h-10 rounded-xl border-2 border-[#07153D] shadow-inner"
                            style={{
                              backgroundColor: draft.bodyColor,
                              backgroundImage: fin.previewCss,
                            }}
                          />
                          <span className="font-display text-[10px] font-extrabold leading-tight truncate w-full">
                            {fin.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {activeCategory === 'wheels' && (
              <>
                <div>
                  <SectionHeading label="Modello Ruote" />
                  <div className="grid grid-cols-3 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {CAR_WHEELS.map((w) => {
                      const active = draft.wheelId === w.id;
                      return (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => void autoSaveCar({ ...draft, wheelId: w.id })}
                          className={`relative min-h-[78px] rounded-xl p-2 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
                            active
                              ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white'
                              : 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
                          }`}
                        >
                          {active && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-md bg-emerald-500 flex items-center justify-center shadow">
                              <Check className="w-3 h-3 text-white stroke-[3]" />
                            </span>
                          )}
                          <WheelPreviewSvg wheelId={w.id} rimColor={draft.rimColor} />
                          <span className="font-display text-[10px] font-extrabold leading-tight truncate w-full">
                            {w.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <SectionHeading label="Colore Cerchi" />
                  <div className="grid grid-cols-4 sm:grid-cols-3 md:grid-cols-4 gap-2">
                    {CAR_BODY_COLORS.map((c) => {
                      const active = draft.rimColor.toUpperCase() === c.hex.toUpperCase();
                      return (
                        <button
                          key={`rim_${c.id}`}
                          type="button"
                          onClick={() => void autoSaveCar({ ...draft, rimColor: c.hex })}
                          aria-label={`Colore cerchi ${c.name}`}
                          className={`relative min-h-[68px] rounded-xl p-1.5 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
                            active
                              ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white'
                              : 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
                          }`}
                        >
                          {active && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-md bg-emerald-500 flex items-center justify-center shadow">
                              <Check className="w-3 h-3 text-white stroke-[3]" />
                            </span>
                          )}
                          <span
                            className="w-8 h-8 rounded-full border-2 border-[#07153D] shadow-inner"
                            style={{ background: c.swatch || c.hex }}
                          />
                          <span className="font-display text-[9px] font-extrabold leading-tight truncate w-full">
                            {c.name.split(' ')[0]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {activeCategory === 'style' && (
              <>
                <div>
                  <SectionHeading label="Alettone" />
                  <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 gap-2">
                    {CAR_SPOILERS.map((sp) => {
                      const active = draft.spoilerId === sp.id;
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => void autoSaveCar({ ...draft, spoilerId: sp.id })}
                          className={`relative min-h-[76px] rounded-xl p-2 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
                            active
                              ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white'
                              : 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
                          }`}
                        >
                          {active && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-md bg-emerald-500 flex items-center justify-center shadow">
                              <Check className="w-3 h-3 text-white stroke-[3]" />
                            </span>
                          )}
                          <SpoilerPreviewSvg spoilerId={sp.id} />
                          <span className="font-display text-[10px] font-extrabold leading-tight truncate w-full">
                            {sp.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <SectionHeading label="Adesivi" />
                  <div className="grid grid-cols-3 gap-2">
                    {CAR_DECALS.map((dc) => {
                      const active = draft.decalId === dc.id;
                      return (
                        <button
                          key={dc.id}
                          type="button"
                          onClick={() => void autoSaveCar({ ...draft, decalId: dc.id })}
                          className={`relative min-h-[76px] rounded-xl p-2 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
                            active
                              ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white'
                              : 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
                          }`}
                        >
                          {active && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-md bg-emerald-500 flex items-center justify-center shadow">
                              <Check className="w-3 h-3 text-white stroke-[3]" />
                            </span>
                          )}
                          <DecalPreviewSvg decalId={dc.id} />
                          <span className="font-display text-[10px] font-extrabold leading-tight truncate w-full">
                            {dc.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <SectionHeading label="Scia Turbo" />
                  <div className="grid grid-cols-3 gap-2">
                    {CAR_TRAILS.map((tr) => {
                      const active = draft.trailId === tr.id;
                      return (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => void autoSaveCar({ ...draft, trailId: tr.id })}
                          className={`relative min-h-[76px] rounded-xl p-2 flex flex-col items-center justify-between text-center transition-all active:scale-95 ${
                            active
                              ? 'bg-sky-400/28 ring-2 ring-amber-300 text-white'
                              : 'bg-[#081A52]/70 hover:bg-[#102C7A]/80 text-white ring-1 ring-white/15'
                          }`}
                        >
                          {active && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-md bg-emerald-500 flex items-center justify-center shadow">
                              <Check className="w-3 h-3 text-white stroke-[3]" />
                            </span>
                          )}
                          <div
                            className="w-9 h-9 rounded-full border-2 border-[#07153D] flex items-center justify-center shadow-lg"
                            style={{
                              background:
                                tr.id === 'rainbow'
                                  ? 'conic-gradient(#EF4444, #FACC15, #22C55E, #38BDF8, #EC4899, #EF4444)'
                                  : `radial-gradient(circle, #FFFFFF 15%, ${tr.color} 75%)`,
                            }}
                          >
                            <Flame className="w-4 h-4 text-[#07153D]" />
                          </div>
                          <span className="font-display text-[10px] font-extrabold leading-tight truncate w-full">
                            {tr.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};

export const CarGaragePanel = React.memo(CarGaragePanelInner);
