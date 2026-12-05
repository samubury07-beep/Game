import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Coins,
  Gift,
  Lock,
  Sparkles,
  Star,
  Trophy,
} from 'lucide-react';
import { api } from '../services/api.ts';
import {
  BATTLE_PASS_TIERS,
  BattlePassTier,
  getAnimalDef,
  getBattlePassPoints,
  PlayerProfile,
} from '../shared/types.ts';

interface BattlePassScreenProps {
  profile: PlayerProfile;
  onProfileChange: (p: PlayerProfile) => void;
  onEquipSkin: (characterId: string) => Promise<void>;
  onBack: () => void;
}

const BattlePassScreenInner: React.FC<BattlePassScreenProps> = ({
  profile,
  onProfileChange,
  onEquipSkin,
  onBack,
}) => {
  const [claimingTier, setClaimingTier] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [rewardModal, setRewardModal] = useState<{
    tier: number;
    rewardType: 'coins' | 'mystery_skin';
    coinsGranted: number;
    unlockedSkinId?: string;
  } | null>(null);

  const currentPoints = getBattlePassPoints(profile);
  const claimedSet = new Set(profile.claimedPassTiers || []);
  const maxPoints = BATTLE_PASS_TIERS[BATTLE_PASS_TIERS.length - 1]?.pointsRequired || 410;
  const nextLocked = BATTLE_PASS_TIERS.find((t) => currentPoints < t.pointsRequired);
  const trackPct = Math.min(100, Math.round((currentPoints / maxPoints) * 100));

  const handleClaim = async (tier: BattlePassTier) => {
    setError('');
    setClaimingTier(tier.tier);
    try {
      const res = await api.claimBattlePass(tier.tier);
      onProfileChange(res.profile);
      setRewardModal({
        tier: tier.tier,
        rewardType: res.rewardType,
        coinsGranted: res.coinsGranted,
        unlockedSkinId: res.unlockedSkinId,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossibile riscattare la ricompensa.');
    } finally {
      setClaimingTier(null);
    }
  };

  const unlockedAnimal = rewardModal?.unlockedSkinId
    ? getAnimalDef(rewardModal.unlockedSkinId)
    : null;

  return (
    <div className="h-full w-full flex flex-col game-backdrop text-white overflow-hidden">
      {/* Top Bar */}
      <header className="shrink-0 game-topbar px-safe px-3 sm:px-5 pt-safe compact-h:pt-1 pb-2 compact-h:pb-1 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="game-btn game-btn-red w-10 h-9 sm:w-12 sm:h-10 compact-h:w-9 compact-h:h-8 rounded-xl flex items-center justify-center shrink-0"
          aria-label="Indietro"
        >
          <ArrowLeft className="w-5 h-5 sm:w-6 sm:h-6 compact-h:w-4 compact-h:h-4 stroke-[3]" />
        </button>

        <h1 className="font-display text-lg sm:text-2xl compact-h:text-base font-extrabold uppercase tracking-wide text-stroke-md truncate">
          Battle Pass
        </h1>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="game-badge-dark rounded-full px-2.5 sm:px-3 py-1 flex items-center gap-1 font-mono-num text-xs font-extrabold">
            <Coins className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{profile.coins}</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col justify-between px-safe px-3 sm:px-6 py-2.5 sm:py-3 compact-h:py-1.5 pb-safe compact-h:pb-1.5 gap-2.5 sm:gap-3 compact-h:gap-1.5 max-w-[1040px] w-full mx-auto">
        {/* Graphic Season Progress Banner */}
        <section className="shrink-0 game-panel rounded-2xl overflow-hidden">
          <div className="game-panel-header px-4 compact-h:px-3 py-2 compact-h:py-1 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-300 shrink-0" />
              <span className="font-display text-sm sm:text-base compact-h:text-xs font-extrabold uppercase tracking-wide text-stroke-sm">
                Stagione Gran Premio
              </span>
            </div>

            <div className="flex items-center gap-3 text-xs compact-h:text-[11px] font-mono-num font-extrabold">
              <span className="flex items-center gap-1 text-amber-300">
                <Trophy className="w-3.5 h-3.5" />
                {profile.wins} Trofei
              </span>
              <span className="text-sky-200/70">·</span>
              <span className="flex items-center gap-1 text-yellow-200">
                <Star className="w-3.5 h-3.5 fill-yellow-300 text-yellow-300" />
                Livello {profile.level}
              </span>
            </div>
          </div>

          <div className="p-3 sm:p-4 compact-h:px-3 compact-h:py-1.5 flex flex-col gap-2 compact-h:gap-1">
            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm compact-h:text-[11px] font-extrabold">
              <span className="text-sky-50 text-stroke-sm">
                Punti Pass:{' '}
                <span className="font-mono-num text-amber-300">{currentPoints}</span>
                <span className="text-sky-200/80 font-mono-num"> / {maxPoints}</span>
              </span>

              <span className="text-[11px] sm:text-xs compact-h:text-[10px] font-bold text-sky-100">
                {nextLocked
                  ? `Prossimo sblocco a ${nextLocked.pointsRequired} pt`
                  : 'Percorso completato!'}
              </span>
            </div>

            {/* Graphic Progress Bar */}
            <div className="h-4 compact-h:h-3 w-full rounded-full bg-[#06133A] border-2 border-[#07153D] p-0.5 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-400 via-cyan-300 to-amber-300 transition-all duration-300 shadow-[inset_0_2px_0_rgba(255,255,255,0.45)]"
                style={{ width: `${Math.max(6, trackPct)}%` }}
              />
            </div>

            <p className="text-[11px] font-semibold text-sky-100/90 compact-h:hidden">
              Vinci gare, ottieni trofei e sali di livello per sbloccare monete e skin animali casuali.
            </p>
          </div>
        </section>

        {error && (
          <div className="shrink-0 game-btn game-btn-red px-4 py-2 rounded-xl font-display text-xs font-extrabold text-center text-stroke-sm">
            {error}
          </div>
        )}

        {/* Horizontal Illustrated Reward Path */}
        <div className="flex-1 min-h-[150px] flex items-center">
          <div className="w-full overflow-x-auto no-scrollbar pb-2 compact-h:pb-1 pt-1">
            <div className="inline-flex items-stretch gap-3 sm:gap-4 compact-h:gap-2.5 px-1 min-w-full">
              {BATTLE_PASS_TIERS.map((tier, idx) => {
                const isUnlocked = currentPoints >= tier.pointsRequired;
                const isClaimed = claimedSet.has(tier.tier);
                const canClaim = isUnlocked && !isClaimed;
                const isMystery = tier.rewardType === 'mystery_skin';

                return (
                  <div
                    key={tier.tier}
                    className="relative flex items-center shrink-0"
                  >
                    {/* Connector bar between tiers */}
                    {idx > 0 && (
                      <div
                        className={`w-4 sm:w-6 h-2.5 -ml-3 sm:-ml-4 mr-0 border-y-2 border-[#07153D] ${
                          isUnlocked
                            ? 'bg-gradient-to-r from-sky-400 to-cyan-300'
                            : 'bg-[#06133A]/85'
                        }`}
                      />
                    )}

                    <article
                      className={`w-[152px] sm:w-[172px] compact-h:w-[134px] rounded-2xl border-[2.5px] border-[#07153D] overflow-hidden flex flex-col justify-between transition-transform ${
                        canClaim
                          ? 'bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 shadow-[0_6px_0_#07153D] -translate-y-1'
                          : isClaimed
                            ? 'bg-gradient-to-b from-emerald-600/90 to-emerald-800/95 shadow-[0_4px_0_#07153D]'
                            : isUnlocked
                              ? 'bg-gradient-to-b from-sky-500 to-blue-700 shadow-[0_4px_0_#07153D]'
                              : 'bg-gradient-to-b from-[#122D7A]/90 to-[#06133A]/95 shadow-[0_4px_0_#07153D] opacity-90'
                      }`}
                    >
                      {/* Tier Header */}
                      <div className="bg-[#06133A] px-3 compact-h:px-2.5 py-1.5 compact-h:py-1 flex items-center justify-between border-b-2 border-[#07153D]">
                        <span className="font-display text-xs sm:text-sm compact-h:text-[11px] font-extrabold text-sky-300 text-stroke-sm">
                          Soglia {tier.tier}
                        </span>
                        <span className="font-mono-num text-[11px] compact-h:text-[10px] font-extrabold text-sky-100">
                          {tier.pointsRequired} pt
                        </span>
                      </div>

                      {/* Illustrated Reward Graphic */}
                      <div className="p-2.5 sm:p-3 compact-h:p-1.5 flex flex-col items-center justify-center text-center gap-1.5 sm:gap-2 compact-h:gap-1 flex-1">
                        <div
                          className={`relative w-16 h-16 sm:w-22 sm:h-22 compact-h:w-11 compact-h:h-11 rounded-2xl compact-h:rounded-xl border-[2.5px] border-[#07153D] flex items-center justify-center shadow-[inset_0_2px_0_rgba(255,255,255,0.3),0_3px_0_#07153D] ${
                            isMystery
                              ? 'bg-gradient-to-br from-fuchsia-500 via-indigo-500 to-sky-400'
                              : 'bg-gradient-to-br from-yellow-300 via-amber-400 to-sky-500'
                          }`}
                        >
                          {isMystery ? (
                            <div className="flex flex-col items-center">
                              <Gift className="w-10 h-10 compact-h:w-6 compact-h:h-6 text-white drop-shadow-[0_2px_0_#07153D] stroke-[2.3]" />
                              <span className="mt-0.5 font-display text-[9px] compact-h:text-[7.5px] font-extrabold uppercase bg-[#06133A] text-amber-300 px-1.5 rounded">
                                Random
                              </span>
                            </div>
                          ) : (
                            <div className="flex flex-col items-center">
                              <Coins className="w-10 h-10 compact-h:w-6 compact-h:h-6 text-white drop-shadow-[0_2px_0_#07153D] stroke-[2.3]" />
                            </div>
                          )}

                          {!isUnlocked && (
                            <div className="absolute inset-0 rounded-[13px] compact-h:rounded-[9px] bg-black/50 flex items-center justify-center">
                              <Lock className="w-7 h-7 compact-h:w-5 compact-h:h-5 text-sky-100 drop-shadow-[0_2px_0_#07153D]" />
                            </div>
                          )}
                        </div>

                        <div>
                          <p className="font-display text-sm sm:text-base compact-h:text-xs font-extrabold text-white text-stroke-sm leading-tight">
                            {tier.label}
                          </p>
                          <p className="text-[10px] font-bold text-sky-100/90 mt-0.5 compact-h:hidden">
                            {isMystery ? 'Sblocca un animale casuale' : 'Monete per l’armadietto'}
                          </p>
                        </div>
                      </div>

                      {/* Footer Action */}
                      <div className="px-2.5 compact-h:px-2 pb-2.5 compact-h:pb-1.5">
                        {isClaimed ? (
                          <div className="w-full py-2 compact-h:py-1 rounded-xl bg-[#06133A]/80 border-2 border-[#07153D] font-display text-xs compact-h:text-[11px] font-extrabold uppercase text-emerald-300 flex items-center justify-center gap-1">
                            <Check className="w-4 h-4 compact-h:w-3.5 compact-h:h-3.5 stroke-[3]" />
                            <span>Riscattato</span>
                          </div>
                        ) : canClaim ? (
                          <button
                            type="button"
                            disabled={claimingTier !== null}
                            onClick={() => handleClaim(tier)}
                            className="game-btn game-btn-yellow w-full py-2 compact-h:py-1 rounded-xl font-display text-xs sm:text-sm compact-h:text-[11px] font-extrabold uppercase text-stroke-sm disabled:opacity-60"
                          >
                            {claimingTier === tier.tier ? 'Attendi...' : 'Riscatta!'}
                          </button>
                        ) : (
                          <div className="w-full py-2 compact-h:py-1 rounded-xl bg-[#06133A]/75 border-2 border-[#07153D] font-display text-[11px] compact-h:text-[10px] font-extrabold uppercase text-sky-200/80 flex items-center justify-center gap-1">
                            <Lock className="w-3.5 h-3.5 compact-h:w-3 compact-h:h-3" />
                            <span>{Math.max(0, tier.pointsRequired - currentPoints)} pt</span>
                          </div>
                        )}
                      </div>
                    </article>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Reward Unlock Reveal Modal */}
      {rewardModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-[360px] game-panel rounded-2xl overflow-hidden text-center">
            <div className="game-panel-header px-4 py-2.5 flex items-center justify-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-300" />
              <h2 className="font-display text-lg font-extrabold uppercase text-stroke-sm">
                Ricompensa Soglia {rewardModal.tier}!
              </h2>
            </div>

            <div className="p-5 space-y-4">
              {rewardModal.rewardType === 'mystery_skin' && unlockedAnimal ? (
                <>
                  <div
                    className="w-24 h-24 mx-auto rounded-2xl border-[3px] border-[#07153D] flex flex-col items-center justify-center shadow-[0_5px_0_#07153D]"
                    style={{ backgroundColor: unlockedAnimal.accentColor }}
                  >
                    <span className="font-display text-2xl font-extrabold text-white text-stroke-md">
                      {unlockedAnimal.name.slice(0, 2).toUpperCase()}
                    </span>
                  </div>
                  <div>
                    <p className="text-xs font-extrabold uppercase text-amber-200">
                      Nuova Skin Sbloccata!
                    </p>
                    <h3 className="font-display text-2xl font-extrabold text-white text-stroke-md mt-0.5">
                      {unlockedAnimal.name}
                    </h3>
                    <p className="text-xs font-bold text-sky-100 mt-1">
                      {unlockedAnimal.tagline}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await onEquipSkin(unlockedAnimal.id);
                        setRewardModal(null);
                      }}
                      className="game-btn game-btn-green flex-1 py-2.5 rounded-xl font-display text-sm font-extrabold uppercase text-stroke-sm"
                    >
                      Usa Subito
                    </button>
                    <button
                      type="button"
                      onClick={() => setRewardModal(null)}
                      className="game-btn game-btn-yellow flex-1 py-2.5 rounded-xl font-display text-sm font-extrabold uppercase text-stroke-sm"
                    >
                      OK
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="w-24 h-24 mx-auto rounded-2xl border-[3px] border-[#07153D] bg-gradient-to-br from-yellow-300 to-sky-500 flex items-center justify-center shadow-[0_5px_0_#07153D]">
                    <Coins className="w-12 h-12 text-white drop-shadow-[0_2px_0_#07153D]" />
                  </div>
                  <div>
                    <p className="text-xs font-extrabold uppercase text-amber-200">
                      Monete Ottenute
                    </p>
                    <h3 className="font-display text-3xl font-extrabold text-amber-300 text-stroke-md mt-0.5">
                      +{rewardModal.coinsGranted}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRewardModal(null)}
                    className="game-btn game-btn-yellow w-full py-2.5 rounded-xl font-display text-base font-extrabold uppercase text-stroke-sm"
                  >
                    Fantastico!
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const BattlePassScreen = React.memo(BattlePassScreenInner);
