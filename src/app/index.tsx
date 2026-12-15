import { Component, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  View, Text, TextInput, Pressable, FlatList, Image, ScrollView,
  StyleSheet, ActivityIndicator, Alert, BackHandler, Linking, KeyboardAvoidingView, Platform,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';
import * as ImagePicker from 'expo-image-picker';

const GEMINI_KEY = '__GEMINI_KEY__';
const MODEL = 'gemini-3.5-flash-lite';
// Modèle réellement utilisé. Si MODEL disparaît (erreur 404), l'app en choisit
// un autre disponible chez Google et s'en souvient.
let activeModel = MODEL;
const MODEL_KEY = 'aigym:model';
const WELCOME_SKIP_KEY = 'aigym:welcomeskip';
const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/';

async function findAvailableModel(failed: string): Promise<string | null> {
  try {
    const res = await fetch(GEMINI_API + 'models?pageSize=200', {
      headers: { 'x-goog-api-key': GEMINI_KEY },
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    const skip = /tts|image|embed|live|audio|veo|imagen|robot|computer|learnlm|gemma|aqa|vision|native/i;
    const ranked = (data?.models ?? [])
      .filter((m: any) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
      .map((m: any) => String(m.name ?? '').replace(/^models\//, ''))
      .filter((n: string) => n.startsWith('gemini') && n !== failed && !skip.test(n))
      .map((n: string) => {
        const v = parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) ?? [])[1] ?? '0');
        const kind = /flash-lite/.test(n) ? 3 : /flash/.test(n) ? 2 : 0;
        const stable = /preview|exp|latest/.test(n) ? 0 : 1;
        return { n, score: kind * 1000 + stable * 100 + v };
      })
      .filter((x: any) => x.score >= 2000)
      .sort((a: any, b: any) => b.score - a.score);
    return ranked.length ? ranked[0].n : null;
  } catch {
    return null;
  }
}

// Clé YouTube (optionnelle) pour ouvrir directement la vidéo de chaque exercice.
// Sans clé, le bouton vidéo ouvre une recherche YouTube.
const YT_KEY = '__YT_KEY__';
const VIDEO_SUFFIX = 'exercise proper form tutorial';
// Chaînes YouTube privilégiées pour les vidéos (nom @ de la chaîne, sans le @).
// Si une chaîne est introuvable, elle est simplement ignorée.
const PREFERRED_CHANNELS = [
  { name: 'DeltaBolic', handle: 'DeltaBolic' },
  { name: 'Bodybuilding.com', handle: 'bodybuildingcom' },
  { name: 'Ariel Yu', handle: 'ArielYu_Fit' },
  { name: 'Renaissance Periodization', handle: 'RenaissancePeriodization' },
];
const CHANNELS_KEY = 'aigym:channels';

const BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/';
const LOGO = require('../../assets/logo.png');
const FOND = require('../../assets/fond.jpg');
const BG_OPACITY = 0.16; // opacité du fond d'écran (0 = invisible, 1 = plein)

const PLAN_KEY = 'aigym:plan';
const PROGNAME_KEY = 'legym:progname';
const PROGS_KEY = 'legym:portalprogs';
const NUTRIS_KEY = 'legym:portalnutris';
const LOCALPROGS_KEY = 'legym:localprogs';
const CURLOCAL_KEY = 'legym:curlocal';
const LOCALNUTRIS_KEY = 'legym:localnutris';
const CURLOCALN_KEY = 'legym:curlocaln';
const NUTRIID_KEY = 'legym:nutriid';
const HIST_KEY = 'aigym:history';
const NOTES_KEY = 'aigym:notes';
const SETTINGS_KEY = 'aigym:settings';
const WORKOUTS_KEY = 'aigym:workouts';
const VIDEOS_KEY = 'aigym:videos3'; // v2: on repart à neuf (anciennes vidéos approximatives effacées)
const RECENT_KEY = 'aigym:recent';
const NUTRI_KEY = 'aigym:nutrition';
const VLINKS_KEY = 'aigym:vlinks';
const PHOTO_PREFIX = 'aigym:photo:';
const YTTHUMB_PREFIX = 'aigym:ytthumb2:'; // image du mouvement enregistrée depuis la vidéo YouTube
const LAST_ERR_KEY = 'aigym:lasterror';
const PORTAL_KEY = 'aigym:portal';
const PORTAL_URL = 'https://kpxhjsydncubtqkdtpub.supabase.co';
const PORTAL_PUB = 'sb_publishable_nDcX1OLwhXQqGPdF-ZqVZg_wip8_TX2'; // clé publique (sans danger dans l'app)
type PortalSess = { email: string; refresh: string; access: string; exp: number };
type PortalStore = { email: string; refresh: string; lastKey: string; programId: string; profileId: string; pending: string[] };
let portalSess: PortalSess | null = null;
async function portalAuth(grant: 'password' | 'refresh_token', body: Record<string, string>) {
  const r = await fetch(`${PORTAL_URL}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST', headers: { apikey: PORTAL_PUB, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.msg || 'Connexion refusée (courriel ou mot de passe).');
  return j;
}
async function portalHeaders(): Promise<Record<string, string>> {
  if (!portalSess) throw new Error('Pas connecté au portail.');
  if (portalSess.exp < Date.now() + 60000) {
    const j = await portalAuth('refresh_token', { refresh_token: portalSess.refresh });
    portalSess = { email: portalSess.email, refresh: j.refresh_token, access: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  }
  return { apikey: PORTAL_PUB, Authorization: 'Bearer ' + portalSess.access, 'Content-Type': 'application/json' };
}
async function portalGet(path: string): Promise<any[]> {
  const r = await fetch(PORTAL_URL + '/rest/v1/' + path, { headers: await portalHeaders() });
  const j: any = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && j.message) || 'Erreur du portail (' + r.status + ')');
  return Array.isArray(j) ? j : [];
}
async function portalUpsertLogs(rows: any[]) {
  const r = await fetch(PORTAL_URL + '/rest/v1/workout_logs?on_conflict=client_id', {
    method: 'POST', headers: { ...(await portalHeaders()), Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows),
  });
  if (!r.ok) { const j: any = await r.json().catch(() => ({})); throw new Error(j.message || 'Envoi refusé (' + r.status + ')'); }
}

// Sans Expo Go, une erreur ferme l'app sans rien montrer. Ici on garde l'erreur en mémoire,
// puis on l'affiche au prochain démarrage pour pouvoir la corriger.
const g: any = globalThis as any;
if (g.ErrorUtils && !g.__aigymErrHandler) {
  g.__aigymErrHandler = true;
  const prevHandler = g.ErrorUtils.getGlobalHandler?.();
  g.ErrorUtils.setGlobalHandler((error: any, isFatal?: boolean) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (prevHandler) prevHandler(error, isFatal);
    };
    try {
      AsyncStorage.setItem(
        LAST_ERR_KEY,
        JSON.stringify({
          msg: String(error?.message ?? error),
          stack: String(error?.stack ?? '').slice(0, 1200),
          at: Date.now(),
        })
      ).then(finish, finish);
    } catch {
      finish();
    }
    setTimeout(finish, 800);
  });
}

// Erreurs d'affichage: on montre l'erreur au lieu de fermer l'app
class ErrorBoundary extends Component<{ children: ReactNode }, { error: any }> {
  state = { error: null as any };
  static getDerivedStateFromError(error: any) {
    return { error };
  }
  render() {
    if (this.state.error) {
      const e = this.state.error;
      return (
        <ScrollView
          style={{ flex: 1, backgroundColor: '#FFFFFF' }}
          contentContainerStyle={{ padding: 20, paddingTop: 70 }}
        >
          <Text style={{ color: '#0F2A47', fontSize: 24, fontWeight: '900', marginBottom: 8 }}>
            Oups, une erreur est survenue
          </Text>
          <Text style={{ color: '#9AA0AC', fontSize: 15, marginBottom: 14 }}>
            Fais une capture d'écran de cette page et envoie-la pour qu'on corrige le problème.
          </Text>
          <Text style={{ color: '#7CC4F5', fontSize: 15, fontWeight: '700', marginBottom: 10 }}>
            {String(e?.message ?? e)}
          </Text>
          <Text style={{ color: '#9AA0AC', fontSize: 12, lineHeight: 17 }}>
            {String(e?.stack ?? '').slice(0, 1500)}
          </Text>
          <Pressable
            onPress={() => this.setState({ error: null })}
            style={{
              backgroundColor: '#2F6FA8', padding: 16, borderRadius: 14,
              alignItems: 'center', marginTop: 20,
            }}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '800' }}>Réessayer</Text>
          </Pressable>
        </ScrollView>
      );
    }
    return this.props.children;
  }
}

const C = {
  bg: '#E6EDF6',
  card: '#BDD3EC',
  card2: '#A6C3E3',
  line: '#6A8DB6',
  accent: '#1F5FA0', // bleu du logo LeGym
  accentDim: 'rgba(47, 111, 168, 0.22)',
  text: '#081C36',
  muted: '#3B4F68',
  red: '#D93636',
  ok: '#1E9E57',
  flame: '#C95A0C', // bleu ciel: chiffres, records, infos
  silver: '#081C36', // blanc du logo: nom de l'app
  accentText: '#154B86', // bleu clair pour le texte (lisible sur fond sombre)
  onAccent: '#FFFFFF', // texte sur fond rouge
};

type Effort = 'facile' | 'bien' | 'dur';

type Exercise = {
  id: string; name: string; primaryMuscles: string[];
  equipment: string | null; category: string; level: string; images: string[];
  mechanic?: string | null;
};
type Item = { ex: Exercise; sets: number; reps: string; rest?: number; tempo?: string; cardio?: boolean; startWeight?: number };
type Day = { name: string; items: Item[] };
type SetEntry = { id: string; weight: number; reps: number; effort: Effort; at?: number };
type SessionLog = {
  date: string;
  done?: boolean; // exercice terminé (coche verte)
  day?: number; // journée du programme où l'exercice a été fait
  sets: { weight: number; reps: number; effort?: Effort; at?: number }[];
};
type History = Record<string, SessionLog[]>;
type ScreenName =
  | 'profile' | 'program' | 'day' | 'exercise' | 'edit' | 'picker' | 'stats' | 'adapt'
  | 'calendar' | 'finish' | 'nutrition' | 'builder' | 'portal' | 'chat' | 'myprogs' | 'mynutris' | 'menu';
type PickerMode = 'replace' | 'add' | 'addCardio';
type AdaptInfo = { idx: number; original: Day; text: string };

const GOALS = ['Prendre du muscle', 'Devenir plus fort', 'Perdre du gras', 'Sèche de compétition', 'Endurance musculaire', 'Remise en forme', 'Puissance'];
const DAYS = ['2', '3', '4', '5', '6', '7'];
const GEAR = ['Gym complet', 'Haltères seulement', 'Poids du corps'];
const LEVELS = ['Débutant', 'Intermédiaire', 'Avancé'];
const PICKER_MUSCLES = [
  'chest', 'lats', 'middle back', 'shoulders', 'biceps', 'triceps', 'quadriceps', 'hamstrings',
  'glutes', 'calves', 'abdominals', 'lower back', 'traps', 'forearms', 'adductors', 'abductors',
];
const TIMES = [
  { label: '30 min', min: 30 }, { label: '45 min', min: 45 }, { label: '1 h', min: 60 },
  { label: '1 h 15', min: 75 }, { label: '1 h 30', min: 90 }, { label: '1 h 45', min: 105 },
  { label: '2 h', min: 120 },
];

// ---------- Adaptation de séance: zones à ménager ----------
type AreaDef = {
  label: string;
  muscles: string[]; // muscles principaux à éviter
  words: string[]; // mots (début de mot) des exercices à éviter
  test?: (e: Exercise) => boolean; // règle plus fine (matériel, prise...)
  prefer: string[]; // mots des alternatives plus douces (notées ★)
  tip: string; // principes donnés à l'IA
};

const PRESS_SAFE_RE = /neutral|hammer|squeeze|floor|landmine/i;

const AREA_DEFS: AreaDef[] = [
  {
    label: 'Épaules', muscles: [],
    words: ['overhead', 'military', 'upright', 'arnold', 'behind the neck', 'push press', 'dip', 'clean', 'snatch', 'jerk', 'handstand', 'pike'],
    test: (e) => {
      const n = e.name.toLowerCase();
      const eq = e.equipment ?? '';
      const m = e.primaryMuscles[0] ?? '';
      if (/wide[- ]grip/.test(n)) return true;
      // Développés: barre, Smith ou haltères en prise classique = à éviter. Machine, câble, prise neutre = OK
      if (m === 'chest' && /press|bench/.test(n)) {
        if (PRESS_SAFE_RE.test(n)) return false;
        return eq === 'barbell' || eq === 'e-z curl bar' || eq === 'dumbbell' || /smith/.test(n);
      }
      if (m === 'chest' && /\bfly|flye/.test(n) && eq !== 'cable' && eq !== 'machine') return true;
      // Muscles des épaules: seulement élévations ou arrière d'épaule à la machine/au câble, ou prise neutre
      if (m === 'shoulders') {
        if (/neutral|landmine/.test(n)) return false;
        const gentle = /lateral|rear|reverse|face pull|fly/.test(n) && (eq === 'machine' || eq === 'cable');
        return !gentle;
      }
      return false;
    },
    prefer: ['neutral', 'hammer', 'machine', 'cable', 'landmine', 'floor', 'squeeze', 'face pull', 'rear', 'reverse pec'],
    tip: "Épaules : évite les développés avec barre ou en prise classique, les mouvements au-dessus de la tête, les dips et les tirages derrière la nuque. Privilégie les prises neutres (paumes face à face), les machines guidées (développé machine à prise neutre), les câbles, la presse landmine, le développé au sol et les coudes près du corps.",
  },
  {
    label: 'Bas du dos', muscles: ['lower back'],
    words: ['deadlift', 'good morning', 'bent over', 'bent-over', 't-bar', 'hyperextension', 'back extension', 'barbell squat', 'full squat', 'front squat', 'overhead squat', 'clean', 'snatch', 'swing', 'military', 'sit-up', 'superman'],
    prefer: ['machine', 'supported', 'chest-supported', 'cable', 'seated', 'neutral'],
    tip: "Bas du dos : évite les charges qui compressent la colonne (soulevés de terre, good mornings, rowings penchés, squats à la barre). Privilégie les exercices guidés ou avec appui (rowing poitrine appuyée, machines, câbles assis) et le gainage anti-rotation.",
  },
  {
    label: 'Genoux', muscles: [],
    words: ['squat', 'lunge', 'leg extension', 'leg press', 'step-up', 'step up', 'jump', 'hop', 'pistol', 'sissy', 'hack', 'bulgarian', 'split', 'wall sit', 'box', 'spanish', 'terminal knee', 'sled'],
    prefer: ['romanian', 'stiff', 'hip thrust', 'glute bridge', 'leg curl', 'back extension', 'hyperextension', 'pull-through', 'abduction', 'adduction', 'machine', 'seated', 'hamstring'],
    tip: "Genoux : évite les squats (barre, cage, Smith, hack, pendule), les fentes, les presses à jambes, les extensions de jambes, les sauts et les step-ups. Privilégie les mouvements dominants des hanches (soulevé de terre roumain, hip thrust, ponts fessiers, leg curl, extension lombaire, abduction et adduction à la machine).",
  },
  {
    label: 'Coudes', muscles: [],
    words: ['skull', 'french press', 'dip', 'pull-up', 'pullup', 'chin-up', 'chin up', 'close-grip', 'close grip', 'preacher', 'diamond', 'overhead triceps', 'overhead cable'],
    prefer: ['cable', 'machine', 'neutral', 'hammer', 'rope', 'pushdown'],
    tip: "Coudes : évite les extensions triceps au-dessus de la tête ou couché, les dips, les tractions et les curls pupitre lourds. Privilégie les câbles avec corde, les prises neutres (curl marteau), les machines et des charges modérées avec amplitude contrôlée.",
  },
  {
    label: 'Poignets', muscles: ['forearms'],
    words: ['wrist', 'push-up', 'pushup', 'handstand', 'front squat', 'clean', 'snatch', 'barbell curl', 'farmer', 'dip'],
    prefer: ['neutral', 'hammer', 'machine', 'cable', 'rope'],
    tip: "Poignets : évite les appuis sur les mains (pompes, dips), les barres droites et les prises en extension forcée. Privilégie les prises neutres, les poignées de machines et de câbles, et les sangles de tirage au besoin.",
  },
  {
    label: 'Hanches', muscles: ['abductors', 'adductors'],
    words: ['lunge', 'sumo', 'split squat', 'hip thrust', 'cossack', 'leg raise', 'hip flexor', 'bulgarian', 'deep'],
    prefer: ['machine', 'seated', 'supported', 'cable'],
    tip: "Hanches : évite les fentes, les squats sumo ou profonds et les levers de jambes. Privilégie les machines assises, les mouvements guidés et une amplitude confortable.",
  },
  {
    label: 'Nuque / cou', muscles: ['traps'],
    words: ['neck', 'shrug', 'upright', 'behind the neck', 'overhead', 'military', 'clean', 'snatch'],
    prefer: ['machine', 'supported', 'seated', 'neutral'],
    tip: "Nuque et cou : évite les haussements d'épaules lourds, les mouvements au-dessus de la tête et derrière la nuque. Privilégie les machines avec appui de la tête et du dos, en gardant la nuque neutre.",
  },
  {
    label: 'Chevilles', muscles: ['calves'],
    words: ['jump', 'hop', 'skip', 'plyo', 'bound', 'sprint', 'lunge', 'calf'],
    prefer: ['seated', 'machine', 'cable'],
    tip: "Chevilles : évite les sauts, les sprints, les fentes et les élévations de mollets debout. Privilégie les machines assises et les mouvements stables.",
  },
  {
    label: 'Mollets', muscles: ['calves'],
    words: ['jump', 'hop', 'skip', 'plyo', 'bound', 'sprint', 'calf'],
    prefer: ['seated', 'machine'],
    tip: "Mollets : évite les sauts, les sprints et les élévations de mollets. Privilégie les mouvements des hanches et des cuisses sans impact.",
  },
  {
    label: 'Ischio-jambiers', muscles: ['hamstrings'],
    words: ['deadlift', 'good morning', 'nordic', 'glute ham', 'glute-ham', 'sprint', 'stiff'],
    prefer: ['machine', 'seated', 'cable', 'quad'],
    tip: "Ischio-jambiers : évite les soulevés de terre, good mornings, nordiques et sprints. Privilégie les quadriceps et les fessiers à la machine, avec un étirement progressif.",
  },
  {
    label: 'Pectoraux', muscles: ['chest'],
    words: ['bench', 'push-up', 'pushup', 'fly', 'dip', 'crossover', 'pec deck'],
    prefer: ['machine', 'cable', 'neutral'],
    tip: "Pectoraux : évite les développés, pompes, dips et écartés. Concentre le travail sur le dos, les épaules (sans écarté) et les bras avec des machines.",
  },
];

const AREA_RULES = AREA_DEFS.map((r) => ({
  ...r,
  re: r.words.length > 0 ? new RegExp('\\b(' + r.words.join('|') + ')', 'i') : /(?!)/,
  preferRes: r.prefer.map((w) => new RegExp('\\b' + w, 'i')),
}));

const ADAPT_OPTIONS = [
  { key: 'time', label: 'Seulement 30 minutes' },
  { key: 'gear', label: 'Haltères et poids du corps seulement' },
  { key: 'light', label: 'Séance plus légère (fatigue)' },
];

const LOWER_AREAS = ['Genoux', 'Chevilles', 'Mollets', 'Hanches'];
const HIGH_IMPACT = /\b(run|jog|jump|rope|skip|sprint|burpee|stair|step|hurdle|plyo|mountain|box)/i;
const LOW_IMPACT = /\b(bik|cycl|row|elliptic|swim|walk)/i;
const GEAR_OK = ['dumbbell', 'body only', 'kettlebells', 'bands'];
const PREFERRED_MUSCLES = ['chest', 'lats', 'quadriceps', 'hamstrings', 'glutes', 'abdominals', 'middle back', 'biceps', 'triceps'];

// Cet exercice sollicite-t-il une zone à ménager ?
function violates(ex: Exercise, areas: string[]) {
  const muscle = (ex.primaryMuscles[0] ?? '').toLowerCase();
  for (const label of areas) {
    const rule = AREA_RULES.find((r) => r.label === label);
    if (!rule) continue;
    if (rule.muscles.includes(muscle)) return true;
    if (rule.re.test(ex.name)) return true;
    if (rule.test && rule.test(ex)) return true;
  }
  return false;
}

// Plus le score est haut, plus l'exercice est doux pour les zones à ménager (★ à partir de 4)
function safetyScore(e: Exercise, areas: string[]) {
  let s = 0;
  for (const label of areas) {
    const rule = AREA_RULES.find((r) => r.label === label);
    if (rule) s += rule.preferRes.filter((re) => re.test(e.name)).length * 2;
  }
  if (e.equipment === 'machine') s += 2;
  else if (e.equipment === 'cable') s += 1;
  else if (e.equipment === 'barbell') s -= 1;
  return s;
}

function gearOk(e: Exercise, opts: string[]) {
  return !opts.includes('gear') || GEAR_OK.includes(e.equipment ?? '');
}

// Adaptation sans IA (plan B fiable): remplace par l'alternative la plus douce du même muscle
function adaptByRules(day: Day, areas: string[], opts: string[], safe: Exercise[]): Item[] {
  const used = new Set(day.items.map((it) => it.ex.id));
  const out: Item[] = [];
  for (const it of day.items) {
    if (it.cardio) continue;
    if (!violates(it.ex, areas) && gearOk(it.ex, opts)) {
      out.push({ ...it });
      continue;
    }
    const muscle = it.ex.primaryMuscles[0];
    const alts = safe
      .filter((e) => e.primaryMuscles[0] === muscle && !used.has(e.id))
      .sort((a, b) => safetyScore(b, areas) - safetyScore(a, areas));
    if (alts.length > 0) {
      const top = safetyScore(alts[0], areas);
      const tied = alts.filter((a) => safetyScore(a, areas) >= top - 1);
      const alt = tied[Math.floor(Math.random() * tied.length)];
      used.add(alt.id);
      out.push({ ex: slim(alt), sets: it.sets, reps: it.reps, rest: it.rest, tempo: it.tempo });
    }
  }
  // On garde un volume d'entraînement proche de la séance d'origine (4 à 6 exercices)
  const target = Math.max(4, Math.min(6, day.items.filter((it) => !it.cardio).length));
  if (out.length < target) {
    const muscles = new Set(out.map((it) => it.ex.primaryMuscles[0]));
    if (muscles.has('hamstrings') || muscles.has('quadriceps')) muscles.add('glutes');
    const extras = safe
      .filter((e) => !used.has(e.id) && muscles.has(e.primaryMuscles[0]))
      .sort((a, b) => safetyScore(b, areas) - safetyScore(a, areas));
    for (const e of extras) {
      if (out.length >= target) break;
      used.add(e.id);
      out.push({ ex: slim(e), sets: 3, reps: '8-12' });
    }
  }
  if (out.length < 3) {
    for (const m of PREFERRED_MUSCLES) {
      if (out.length >= 4) break;
      const e = safe
        .filter((x) => x.primaryMuscles[0] === m && !used.has(x.id))
        .sort((a, b) => safetyScore(b, areas) - safetyScore(a, areas))[0];
      if (e) {
        used.add(e.id);
        out.push({ ex: slim(e), sets: 3, reps: '8-12' });
      }
    }
  }
  let result = out;
  if (opts.includes('time')) {
    result = result.slice(0, 4).map((it) => ({ ...it, sets: Math.min(it.sets, 3) }));
  }
  if (opts.includes('light')) {
    result = result.map((it) => ({ ...it, sets: Math.max(2, it.sets - 1) }));
  }
  return result;
}

// Liste lisible des remplacements: « Ancien → Nouveau »
function swapLines(oldItems: Item[], newItems: Item[]) {
  const newIds = new Set(newItems.map((i) => i.ex.id));
  const oldIds = new Set(oldItems.map((i) => i.ex.id));
  const removed = oldItems.filter((i) => !i.cardio && !newIds.has(i.ex.id));
  const added = newItems.filter((i) => !oldIds.has(i.ex.id));
  const used = new Set<string>();
  const lines: string[] = [];
  for (const r of removed) {
    const m = r.ex.primaryMuscles[0];
    const a =
      added.find((x) => !used.has(x.ex.id) && x.ex.primaryMuscles[0] === m) ??
      added.find((x) => !used.has(x.ex.id));
    if (a) {
      used.add(a.ex.id);
      lines.push(`${r.ex.name} → ${a.ex.name}`);
    } else {
      lines.push(`${r.ex.name} (retiré)`);
    }
  }
  return lines;
}

// Cardio: moins d'impact si la zone ménagée est le bas du corps, plus court si peu de temps
function adaptCardio(items: Item[], areas: string[], opts: string[], allEx: Exercise[]): Item[] {
  const lower = areas.some((a) => LOWER_AREAS.includes(a));
  const cardioPool = allEx.filter((e) => e.category === 'cardio');
  return items.map((it) => {
    let ex = it.ex;
    if (lower && HIGH_IMPACT.test(ex.name)) {
      const alt = cardioPool.find((e) => LOW_IMPACT.test(e.name) && !HIGH_IMPACT.test(e.name));
      if (alt) ex = slim(alt);
    }
    let minutes = parseInt(it.reps, 10) || 15;
    if (opts.includes('time') || opts.includes('light')) minutes = Math.min(minutes, 10);
    return { ...it, ex, reps: `${minutes} min` };
  });
}

const MUSCLE_FR: Record<string, string> = {
  chest: 'Pectoraux',
  lats: 'Dos (Grand dorsal)',
  'middle back': 'Haut du dos',
  'lower back': 'Bas du dos',
  traps: 'Trapèzes',
  shoulders: 'Épaules',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Avant-bras',
  quadriceps: 'Quadriceps',
  hamstrings: 'Ischio-jambiers',
  glutes: 'Fessiers',
  calves: 'Mollets',
  abdominals: 'Abdominaux',
  abductors: 'Abducteurs',
  adductors: 'Adducteurs',
};

// ===== ENGINE START =====
// ---------- Bibliothèque agrandie: mouvements ajoutés à la base d'exercices ----------
// [nom, muscle principal, équipement, niveau, mécanique]
type CustomRow = [string, string, string | null, string, 'compound' | 'isolation'];

const CUSTOM_STRENGTH: CustomRow[] = [
  // Quadriceps
  ['Pendulum Squat', 'quadriceps', 'machine', 'intermediate', 'compound'],
  ['Belt Squat', 'quadriceps', 'machine', 'intermediate', 'compound'],
  ['Reverse Hack Squat', 'quadriceps', 'machine', 'intermediate', 'compound'],
  ['Smith Machine Squat', 'quadriceps', 'machine', 'beginner', 'compound'],
  ['Smith Machine Split Squat', 'quadriceps', 'machine', 'intermediate', 'compound'],
  ['Bulgarian Split Squat (Dumbbell)', 'quadriceps', 'dumbbell', 'intermediate', 'compound'],
  ['Heels-Elevated Goblet Squat', 'quadriceps', 'dumbbell', 'beginner', 'compound'],
  ['Dumbbell Walking Lunge', 'quadriceps', 'dumbbell', 'beginner', 'compound'],
  ['Dumbbell Reverse Lunge', 'quadriceps', 'dumbbell', 'beginner', 'compound'],
  ['Dumbbell Step-Up', 'quadriceps', 'dumbbell', 'beginner', 'compound'],
  ['Kettlebell Reverse Lunge', 'quadriceps', 'kettlebells', 'beginner', 'compound'],
  ['Cyclist Squat', 'quadriceps', 'body only', 'beginner', 'compound'],
  ['Sissy Squat', 'quadriceps', 'body only', 'intermediate', 'isolation'],
  ['Wall Sit', 'quadriceps', 'body only', 'beginner', 'isolation'],
  ['Spanish Squat (Band)', 'quadriceps', 'bands', 'beginner', 'isolation'],
  ['Terminal Knee Extension (Band)', 'quadriceps', 'bands', 'beginner', 'isolation'],
  ['Single-Leg Leg Extension', 'quadriceps', 'machine', 'beginner', 'isolation'],
  ['Single-Leg Leg Press', 'quadriceps', 'machine', 'intermediate', 'compound'],
  ['Zercher Squat', 'quadriceps', 'barbell', 'expert', 'compound'],
  ['Safety Bar Squat', 'quadriceps', 'barbell', 'intermediate', 'compound'],
  ['Pistol Squat to Box', 'quadriceps', 'body only', 'expert', 'compound'],
  // Ischio-jambiers, fessiers, hanches, bas du dos
  ['Seated Leg Curl', 'hamstrings', 'machine', 'beginner', 'isolation'],
  ['Standing Single-Leg Curl', 'hamstrings', 'machine', 'intermediate', 'isolation'],
  ['Nordic Hamstring Curl', 'hamstrings', 'body only', 'expert', 'isolation'],
  ['Dumbbell Romanian Deadlift', 'hamstrings', 'dumbbell', 'beginner', 'compound'],
  ['Single-Leg Romanian Deadlift (Dumbbell)', 'hamstrings', 'dumbbell', 'intermediate', 'compound'],
  ['Glute-Ham Raise', 'hamstrings', 'machine', 'expert', 'compound'],
  ['Cable Pull-Through', 'glutes', 'cable', 'beginner', 'compound'],
  ['Hip Thrust Machine', 'glutes', 'machine', 'beginner', 'compound'],
  ['Barbell Hip Thrust', 'glutes', 'barbell', 'intermediate', 'compound'],
  ['Single-Leg Hip Thrust', 'glutes', 'body only', 'intermediate', 'compound'],
  ['Dumbbell Glute Bridge', 'glutes', 'dumbbell', 'beginner', 'compound'],
  ['Frog Pump', 'glutes', 'body only', 'beginner', 'isolation'],
  ['Cable Glute Kickback', 'glutes', 'cable', 'beginner', 'isolation'],
  ['Glute Kickback Machine', 'glutes', 'machine', 'beginner', 'isolation'],
  ['Reverse Hyperextension', 'glutes', 'machine', 'intermediate', 'compound'],
  ['Banded Lateral Walk', 'abductors', 'bands', 'beginner', 'isolation'],
  ['Hip Abduction Machine', 'abductors', 'machine', 'beginner', 'isolation'],
  ['Hip Adduction Machine', 'adductors', 'machine', 'beginner', 'isolation'],
  ['Copenhagen Plank', 'adductors', 'body only', 'expert', 'isolation'],
  ['45-Degree Back Extension', 'lower back', 'machine', 'beginner', 'isolation'],
  ['Bird Dog', 'lower back', 'body only', 'beginner', 'isolation'],
  // Mollets
  ['Standing Calf Raise Machine', 'calves', 'machine', 'beginner', 'isolation'],
  ['Seated Calf Raise Machine', 'calves', 'machine', 'beginner', 'isolation'],
  ['Leg Press Calf Raise', 'calves', 'machine', 'beginner', 'isolation'],
  ['Donkey Calf Raise', 'calves', 'machine', 'intermediate', 'isolation'],
  ['Single-Leg Dumbbell Calf Raise', 'calves', 'dumbbell', 'beginner', 'isolation'],
  ['Tibialis Raise', 'calves', 'body only', 'beginner', 'isolation'],
  // Pectoraux
  ['Machine Chest Press', 'chest', 'machine', 'beginner', 'compound'],
  ['Incline Machine Chest Press', 'chest', 'machine', 'beginner', 'compound'],
  ['Smith Machine Incline Press', 'chest', 'machine', 'beginner', 'compound'],
  ['Standing Cable Chest Press', 'chest', 'cable', 'beginner', 'compound'],
  ['Low-to-High Cable Fly', 'chest', 'cable', 'beginner', 'isolation'],
  ['High-to-Low Cable Fly', 'chest', 'cable', 'beginner', 'isolation'],
  ['Dumbbell Squeeze Press', 'chest', 'dumbbell', 'beginner', 'compound'],
  ['Dumbbell Floor Press', 'chest', 'dumbbell', 'beginner', 'compound'],
  ['Svend Press', 'chest', 'other', 'beginner', 'isolation'],
  ['Deficit Push-Up', 'chest', 'body only', 'intermediate', 'compound'],
  ['Archer Push-Up', 'chest', 'body only', 'expert', 'compound'],
  // Dos
  ['Chest-Supported T-Bar Row', 'middle back', 'machine', 'beginner', 'compound'],
  ['Chest-Supported Dumbbell Row', 'middle back', 'dumbbell', 'beginner', 'compound'],
  ['Seal Row', 'middle back', 'barbell', 'intermediate', 'compound'],
  ['Meadows Row', 'lats', 'barbell', 'intermediate', 'compound'],
  ['Single-Arm Cable Row', 'lats', 'cable', 'beginner', 'compound'],
  ['Machine High Row', 'middle back', 'machine', 'beginner', 'compound'],
  ['Neutral-Grip Lat Pulldown', 'lats', 'cable', 'beginner', 'compound'],
  ['Single-Arm Lat Pulldown', 'lats', 'cable', 'intermediate', 'compound'],
  ['Straight-Arm Pulldown', 'lats', 'cable', 'beginner', 'isolation'],
  ['Inverted Row', 'middle back', 'body only', 'beginner', 'compound'],
  ['Assisted Pull-Up Machine', 'lats', 'machine', 'beginner', 'compound'],
  ['Cable Face Pull', 'shoulders', 'cable', 'beginner', 'isolation'],
  ['Reverse Pec Deck', 'shoulders', 'machine', 'beginner', 'isolation'],
  ['Cable Rear Delt Fly', 'shoulders', 'cable', 'beginner', 'isolation'],
  ['Machine Shrug', 'traps', 'machine', 'beginner', 'isolation'],
  ['Cable Shrug', 'traps', 'cable', 'beginner', 'isolation'],
  ['Dumbbell Back Extension', 'lower back', 'body only', 'beginner', 'isolation'],
  // Épaules
  ['Cable Lateral Raise', 'shoulders', 'cable', 'beginner', 'isolation'],
  ['Machine Lateral Raise', 'shoulders', 'machine', 'beginner', 'isolation'],
  ['Leaning Dumbbell Lateral Raise', 'shoulders', 'dumbbell', 'intermediate', 'isolation'],
  ['Machine Shoulder Press', 'shoulders', 'machine', 'beginner', 'compound'],
  ['Z Press', 'shoulders', 'barbell', 'expert', 'compound'],
  ['Half-Kneeling Landmine Press', 'shoulders', 'barbell', 'intermediate', 'compound'],
  ['Pike Push-Up', 'shoulders', 'body only', 'intermediate', 'compound'],
  ['Cable Front Raise', 'shoulders', 'cable', 'beginner', 'isolation'],
  // Bras
  ['Bayesian Cable Curl', 'biceps', 'cable', 'intermediate', 'isolation'],
  ['Spider Curl', 'biceps', 'dumbbell', 'intermediate', 'isolation'],
  ['Cable Rope Hammer Curl', 'biceps', 'cable', 'beginner', 'isolation'],
  ['Preacher Curl Machine', 'biceps', 'machine', 'beginner', 'isolation'],
  ['Overhead Cable Triceps Extension', 'triceps', 'cable', 'beginner', 'isolation'],
  ['Rope Triceps Pushdown', 'triceps', 'cable', 'beginner', 'isolation'],
  ['Single-Arm Cable Pushdown', 'triceps', 'cable', 'beginner', 'isolation'],
  ['JM Press', 'triceps', 'barbell', 'expert', 'compound'],
  ['Triceps Dip Machine', 'triceps', 'machine', 'beginner', 'compound'],
  ['Close-Grip Push-Up', 'triceps', 'body only', 'beginner', 'compound'],
  ['Dumbbell Skull Crusher', 'triceps', 'dumbbell', 'intermediate', 'isolation'],
  ['Cable Wrist Curl', 'forearms', 'cable', 'beginner', 'isolation'],
  ['EZ-Bar Reverse Curl', 'forearms', 'e-z curl bar', 'beginner', 'isolation'],
  ['Dumbbell Farmer Carry', 'forearms', 'dumbbell', 'beginner', 'compound'],
  // Abdominaux et gainage
  ['Cable Crunch', 'abdominals', 'cable', 'beginner', 'isolation'],
  ['Hanging Knee Raise', 'abdominals', 'body only', 'beginner', 'isolation'],
  ['Ab Wheel Rollout', 'abdominals', 'other', 'intermediate', 'compound'],
  ['Pallof Press', 'abdominals', 'cable', 'beginner', 'isolation'],
  ['Dead Bug', 'abdominals', 'body only', 'beginner', 'isolation'],
  ['Hollow Body Hold', 'abdominals', 'body only', 'intermediate', 'isolation'],
  ['Side Plank', 'abdominals', 'body only', 'beginner', 'isolation'],
  ['Reverse Crunch', 'abdominals', 'body only', 'beginner', 'isolation'],
  ['Decline Sit-Up', 'abdominals', 'body only', 'intermediate', 'isolation'],
  ['Cable Woodchop', 'abdominals', 'cable', 'beginner', 'isolation'],
  ['Ab Crunch Machine', 'abdominals', 'machine', 'beginner', 'isolation'],
  ['Dragon Flag', 'abdominals', 'body only', 'expert', 'compound'],
  ['Suitcase Carry', 'abdominals', 'dumbbell', 'beginner', 'compound'],
  ['Plank Shoulder Tap', 'abdominals', 'body only', 'beginner', 'compound'],
  ['Bicycle Crunch', 'abdominals', 'body only', 'beginner', 'isolation'],
  // Prises neutres et mouvements doux pour les articulations
  ['Neutral-Grip Machine Chest Press', 'chest', 'machine', 'beginner', 'compound'],
  ['Neutral-Grip Incline Machine Press', 'chest', 'machine', 'beginner', 'compound'],
  ['Neutral-Grip Dumbbell Bench Press', 'chest', 'dumbbell', 'beginner', 'compound'],
  ['Neutral-Grip Dumbbell Incline Press', 'chest', 'dumbbell', 'beginner', 'compound'],
  ['Neutral-Grip Machine Shoulder Press', 'shoulders', 'machine', 'beginner', 'compound'],
  ['Neutral-Grip Dumbbell Shoulder Press', 'shoulders', 'dumbbell', 'beginner', 'compound'],
  ['Neutral-Grip Seated Cable Row', 'middle back', 'cable', 'beginner', 'compound'],
  ['Neutral-Grip Machine Row', 'middle back', 'machine', 'beginner', 'compound'],
  ['Neutral-Grip Machine Pulldown', 'lats', 'machine', 'beginner', 'compound'],
  ['Neutral-Grip Pull-Up', 'lats', 'body only', 'intermediate', 'compound'],
  ['Neutral-Grip Cable Triceps Pushdown', 'triceps', 'cable', 'beginner', 'isolation'],
  ['Chest-Supported Machine Row', 'middle back', 'machine', 'beginner', 'compound'],
  ['Single-Leg Glute Bridge', 'glutes', 'body only', 'beginner', 'compound'],
  ['Machine Hip Extension (Glute Drive)', 'glutes', 'machine', 'beginner', 'compound'],
  ['Cable Hamstring Curl', 'hamstrings', 'cable', 'beginner', 'isolation'],
  ['Stability Ball Hamstring Curl', 'hamstrings', 'body only', 'beginner', 'isolation'],
];

// [nom, équipement, niveau]
const CUSTOM_CARDIO: [string, string | null, string][] = [
  ['Assault Bike', 'machine', 'beginner'],
  ['Ski Erg', 'machine', 'intermediate'],
  ['Sled Push', 'other', 'intermediate'],
  ['Battle Ropes', 'other', 'intermediate'],
  ['Incline Treadmill Walk', 'machine', 'beginner'],
  ['Stair Climber Machine', 'machine', 'beginner'],
  ['Rowing Machine Intervals', 'machine', 'intermediate'],
  ['Elliptical Cross Trainer', 'machine', 'beginner'],
  ['Stationary Bike (Zone 2)', 'machine', 'beginner'],
  ['Jump Rope', 'other', 'beginner'],
  ['Shadow Boxing', 'body only', 'beginner'],
  ['Jumping Jacks', 'body only', 'beginner'],
  ['Burpees', 'body only', 'intermediate'],
  ['High Knees', 'body only', 'beginner'],
  ['Mountain Climbers (Cardio)', 'body only', 'beginner'],
  ['Skater Hops', 'body only', 'intermediate'],
];

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}
function nameKey(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Ajoute nos mouvements à la base (sans doublons de nom)
function mergeLibrary(db: Exercise[]): Exercise[] {
  const seen = new Set(db.map((e) => nameKey(e.name)));
  const extra: Exercise[] = [];
  for (const [name, muscle, equipment, level, mechanic] of CUSTOM_STRENGTH) {
    const k = nameKey(name);
    if (seen.has(k)) continue;
    seen.add(k);
    extra.push({
      id: 'custom_' + slugify(name), name, primaryMuscles: [muscle], equipment,
      category: 'strength', level, images: [], mechanic,
    });
  }
  for (const [name, equipment, level] of CUSTOM_CARDIO) {
    const k = nameKey(name);
    if (seen.has(k)) continue;
    seen.add(k);
    extra.push({
      id: 'custom_' + slugify(name), name, primaryMuscles: ['quadriceps'], equipment,
      category: 'cardio', level, images: [], mechanic: null,
    });
  }
  // Dans un gym: pas de natation, de vélo ou de course dehors, de ski, de kayak, etc.
  const NOT_GYM = /swim|outdoor|trail|hik|kayak|canoe|paddl|surf|snowshoe|sail|rock climb|skiing|cross.?country|skating|^bicycling$|^jogging$|^running$|^walking$/i;
  return [...db, ...extra].filter((e) => e.category !== 'cardio' || !NOT_GYM.test(e.name.trim()));
}

// ---------- Moteur de génération de programme ----------
type Role = 'compound' | 'accessory' | 'isolation';
type Mech = 'compound' | 'isolation' | 'any';
type SlotDef = { muscles: string[]; mech: Mech; hint?: string };
type DayTemplate = { name: string; focus: string; slots: SlotDef[]; legs?: boolean; light?: boolean };
type SlotPlan = { slot: SlotDef; role: Role; sets: number; reps: string; rest: number; tempo: string; cands: Exercise[] };
type DaySkeleton = { name: string; tpl: DayTemplate; slots: SlotPlan[]; cardioMin: number; cardioCands: Exercise[] };

const SL = (mech: Mech, ...muscles: string[]): SlotDef => ({ mech, muscles });
const SLH = (mech: Mech, hint: string, ...muscles: string[]): SlotDef => ({ mech, muscles, hint });

const T_PUSH: DayTemplate = {
  name: 'Poussée', focus: 'pectoraux, épaules, triceps',
  slots: [
    SL('compound', 'chest'), SL('compound', 'shoulders'), SL('compound', 'chest'),
    SL('isolation', 'triceps'), SLH('isolation', 'épaules latérales', 'shoulders'),
    SL('isolation', 'chest'), SL('compound', 'triceps'), SL('isolation', 'triceps'),
    SL('any', 'chest'), SL('any', 'shoulders'),
  ],
};
const T_PULL: DayTemplate = {
  name: 'Tirage', focus: 'dos, biceps, épaules arrière',
  slots: [
    SL('compound', 'lats'), SL('compound', 'middle back'), SL('compound', 'lats', 'middle back'),
    SL('isolation', 'biceps'), SLH('isolation', 'deltoïdes postérieurs (face pull, oiseau)', 'shoulders'),
    SL('any', 'traps'), SL('isolation', 'biceps'), SL('isolation', 'lats'),
    SL('any', 'middle back'), SL('isolation', 'lower back'),
  ],
};
const T_LEGS: DayTemplate = {
  name: 'Jambes', focus: 'quadriceps, ischio-jambiers, fessiers, mollets', legs: true,
  slots: [
    SL('compound', 'quadriceps'), SL('compound', 'hamstrings', 'glutes'), SL('compound', 'glutes', 'quadriceps'),
    SL('isolation', 'hamstrings'), SL('isolation', 'quadriceps'), SL('isolation', 'calves'),
    SL('any', 'glutes'), SL('any', 'adductors', 'abductors'), SL('compound', 'quadriceps'),
    SL('isolation', 'calves'),
  ],
};
const T_LOWER: DayTemplate = { ...T_LEGS, name: 'Bas du corps' };
const T_UPPER: DayTemplate = {
  name: 'Haut du corps', focus: 'pectoraux, dos, épaules, bras',
  slots: [
    SL('compound', 'chest'), SL('compound', 'lats'), SL('compound', 'shoulders'),
    SL('compound', 'middle back'), SL('isolation', 'biceps'), SL('isolation', 'triceps'),
    SL('isolation', 'shoulders'), SL('any', 'chest'), SL('any', 'lats', 'middle back'), SL('any', 'traps'),
  ],
};
const T_FULL: DayTemplate = {
  name: 'Corps complet', focus: 'tout le corps',
  slots: [
    SL('compound', 'quadriceps'), SL('compound', 'chest'), SL('compound', 'lats', 'middle back'),
    SL('compound', 'hamstrings', 'glutes'), SL('compound', 'shoulders'), SL('isolation', 'biceps'),
    SL('isolation', 'triceps'), SL('any', 'abdominals'), SL('isolation', 'calves'), SL('any', 'glutes'),
  ],
};
const T_CHEST: DayTemplate = {
  name: 'Pectoraux', focus: 'pectoraux et triceps',
  slots: [
    SL('compound', 'chest'), SL('compound', 'chest'), SL('compound', 'chest'),
    SL('isolation', 'chest'), SL('isolation', 'chest'), SL('isolation', 'triceps'),
    SL('any', 'chest'), SL('isolation', 'triceps'),
  ],
};
const T_BACK: DayTemplate = {
  name: 'Dos', focus: 'dos et trapèzes',
  slots: [
    SL('compound', 'lats'), SL('compound', 'middle back'), SL('compound', 'lats'),
    SL('compound', 'middle back'), SL('isolation', 'lats'), SL('any', 'traps'),
    SL('isolation', 'lower back'), SLH('isolation', 'deltoïdes postérieurs', 'shoulders'),
  ],
};
const T_SHOULDERS: DayTemplate = {
  name: 'Épaules', focus: 'épaules et trapèzes',
  slots: [
    SL('compound', 'shoulders'), SLH('isolation', 'épaules latérales', 'shoulders'),
    SLH('isolation', 'deltoïdes postérieurs', 'shoulders'), SL('compound', 'shoulders'),
    SL('isolation', 'shoulders'), SL('any', 'traps'), SL('any', 'traps'), SL('any', 'shoulders'),
  ],
};
const T_ARMS: DayTemplate = {
  name: 'Bras', focus: 'biceps, triceps, avant-bras',
  slots: [
    SL('compound', 'triceps'), SL('isolation', 'biceps'), SL('isolation', 'triceps'),
    SL('isolation', 'biceps'), SL('isolation', 'triceps'), SL('isolation', 'biceps'),
    SL('any', 'forearms'), SL('any', 'forearms'),
  ],
};
const T_CORE: DayTemplate = {
  name: 'Récupération active', focus: 'gainage et mobilité', light: true,
  slots: [
    SL('any', 'abdominals'), SL('any', 'abdominals'), SL('any', 'abdominals'), SL('any', 'abdominals'),
    SL('isolation', 'lower back'), SL('isolation', 'glutes'), SL('isolation', 'abductors', 'adductors'),
    SL('any', 'abdominals'),
  ],
};

const SPLITS: Record<number, DayTemplate[][]> = {
  2: [[T_FULL, T_FULL], [T_UPPER, T_LOWER]],
  3: [[T_PUSH, T_PULL, T_LEGS], [T_UPPER, T_LOWER, T_FULL], [T_FULL, T_FULL, T_FULL]],
  4: [
    [T_UPPER, T_LOWER, T_UPPER, T_LOWER],
    [T_PUSH, T_PULL, T_LEGS, T_UPPER],
    [T_CHEST, T_BACK, T_LEGS, T_SHOULDERS],
  ],
  5: [
    [T_PUSH, T_PULL, T_LEGS, T_UPPER, T_LOWER],
    [T_CHEST, T_BACK, T_LEGS, T_SHOULDERS, T_ARMS],
    [T_UPPER, T_LOWER, T_PUSH, T_PULL, T_LEGS],
  ],
  6: [
    [T_PUSH, T_PULL, T_LEGS, T_PUSH, T_PULL, T_LEGS],
    [T_CHEST, T_BACK, T_LEGS, T_SHOULDERS, T_ARMS, T_LOWER],
  ],
  7: [
    [T_PUSH, T_PULL, T_LEGS, T_PUSH, T_PULL, T_LEGS, T_CORE],
    [T_UPPER, T_LOWER, T_PUSH, T_PULL, T_LEGS, T_ARMS, T_CORE],
  ],
};

const STYLE_HINTS = [
  'Privilégie les câbles et les machines guidées pour un travail contrôlé.',
  'Privilégie les haltères et le travail unilatéral (un côté à la fois).',
  'Mélange barres libres et machines, avec quelques variantes originales.',
  'Choisis des variantes originales et peu courantes, mais sûres et adaptées au niveau.',
  'Privilégie les mouvements classiques et efficaces, avec une variante inhabituelle par jour.',
];

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function chooseSplit(n: number): DayTemplate[] {
  const options = SPLITS[Math.min(7, Math.max(2, n))] ?? SPLITS[3];
  return options[Math.floor(Math.random() * options.length)];
}

function matchMech(e: Exercise, mech: Mech) {
  if (mech === 'any') return true;
  if (mech === 'compound') return e.mechanic === 'compound';
  return e.mechanic !== 'compound';
}

// Candidats d'un emplacement: mélangés, en évitant ce qui a déjà été proposé ou utilisé récemment
function slotCandidates(
  pool: Exercise[], slot: SlotDef, avoid: Set<string>, recent: Set<string>, max = 12
): Exercise[] {
  const base = pool.filter((e) => slot.muscles.includes(e.primaryMuscles[0] ?? ''));
  const typed = base.filter((e) => matchMech(e, slot.mech));
  const list = typed.length >= 3 ? typed : base;
  let fresh = list.filter((e) => !avoid.has(e.id) && !recent.has(e.id));
  if (fresh.length < 4) fresh = list.filter((e) => !avoid.has(e.id));
  if (fresh.length < 3) fresh = list;
  return shuffle(fresh).slice(0, max);
}

function shiftReps(r: string, d: number) {
  const m = r.match(/^(\d+)-(\d+)$/);
  if (!m) return r;
  return `${parseInt(m[1], 10) + d}-${parseInt(m[2], 10) + d}`;
}

// Séries, répétitions et repos selon l'objectif, le rôle de l'exercice et le niveau
function schemeFor(goal: string, role: Role, first: boolean, level: string, variant: number) {
  let sets = 3;
  let reps = '8-12';
  let rest = 90;
  if (goal === 'Devenir plus fort') {
    if (role === 'compound') { sets = first ? 5 : 4; reps = first ? '3-5' : '5-6'; rest = first ? 180 : 150; }
    else if (role === 'accessory') { sets = 3; reps = '8-10'; rest = 90; }
    else { sets = 3; reps = '10-12'; rest = 60; }
  } else if (goal === 'Perdre du gras') {
    if (role === 'compound') { sets = 3; reps = '10-12'; rest = 60; }
    else if (role === 'accessory') { sets = 3; reps = '12-15'; rest = 45; }
    else { sets = 3; reps = '15-20'; rest = 30; }
  } else if (goal === 'Sèche de compétition') {
    if (role === 'compound') { sets = 4; reps = '10-12'; rest = 60; }
    else if (role === 'accessory') { sets = 4; reps = '12-15'; rest = 45; }
    else { sets = 4; reps = '15-20'; rest = 30; }
  } else if (goal === 'Endurance musculaire') {
    if (role === 'compound') { sets = 3; reps = '15-20'; rest = 45; }
    else if (role === 'accessory') { sets = 3; reps = '20-25'; rest = 35; }
    else { sets = 3; reps = '20-25'; rest = 30; }
  } else if (goal === 'Remise en forme') {
    if (role === 'compound') { sets = 3; reps = '10-12'; rest = 75; }
    else if (role === 'accessory') { sets = 2; reps = '12-15'; rest = 60; }
    else { sets = 2; reps = '12-15'; rest = 45; }
  } else if (goal === 'Puissance') {
    if (role === 'compound') { sets = first ? 5 : 4; reps = first ? '3-5' : '4-6'; rest = first ? 180 : 150; }
    else if (role === 'accessory') { sets = 3; reps = '6-8'; rest = 90; }
    else { sets = 3; reps = '8-10'; rest = 60; }
  } else {
    if (role === 'compound') { sets = first ? 4 : 3; reps = first ? '6-10' : '8-12'; rest = first ? 120 : 90; }
    else if (role === 'accessory') { sets = 3; reps = '10-12'; rest = 75; }
    else { sets = 3; reps = '12-15'; rest = 60; }
  }
  if (level === 'Débutant') sets = Math.max(2, sets - 1);
  else if (level === 'Avancé' && role === 'compound' && first) sets += 1;
  if (variant > 0) reps = shiftReps(reps, (goal === 'Devenir plus fort' || goal === 'Puissance') ? 1 : 2);
  let tempo = role === 'isolation' ? '2-1-2' : '3-1-1';
  if (goal === 'Devenir plus fort') tempo = role === 'compound' ? '2-1-1' : role === 'accessory' ? '3-1-1' : '2-1-2';
  else if (goal === 'Perdre du gras') tempo = '1-1-1';
  else if (goal === 'Sèche de compétition' || goal === 'Remise en forme') tempo = '2-1-2';
  else if (goal === 'Endurance musculaire') tempo = '2-0-2';
  else if (goal === 'Puissance') tempo = role === 'compound' ? '1-0-X' : role === 'accessory' ? '2-1-1' : '2-1-2';
  return { sets, reps, rest, tempo };
}

// Durée estimée d'un exercice en minutes (travail + repos + transition)
function estMin(sets: number, rest: number) {
  return (sets * (40 + rest) + 60) / 60;
}

// Si les exercices ne tiennent pas dans le temps choisi: on réduit d'abord un peu le repos,
// puis les séries (en gardant les exercices lourds le plus intacts possible)
function fitToBudget(slots: SlotPlan[], budget: number) {
  const total = () => slots.reduce((a, s) => a + estMin(s.sets, s.rest), 0);
  const cutRest = (floorOf: (s: SlotPlan) => number) => {
    let guard = 0;
    while (total() > budget && guard++ < 80) {
      let changed = false;
      for (const s of slots) {
        if (total() <= budget) break;
        const fl = floorOf(s);
        if (s.rest > fl) { s.rest = Math.max(fl, s.rest - 15); changed = true; }
      }
      if (!changed) break;
    }
  };
  const cutSets = (floorOf: (s: SlotPlan) => number) => {
    let guard = 0;
    while (total() > budget && guard++ < 80) {
      let changed = false;
      for (let i = slots.length - 1; i >= 0; i--) {
        if (total() <= budget) break;
        if (slots[i].sets > floorOf(slots[i])) { slots[i].sets -= 1; changed = true; }
      }
      if (!changed) break;
    }
  };
  cutRest((s) => (s.role === 'compound' ? 90 : 45));
  cutSets((s) => (s.role === 'compound' ? 3 : 2));
  cutRest(() => 45);
  cutSets(() => 2);
}

function cardioMinutes(minutes: number, goal: string, light?: boolean) {
  if (light) return Math.min(20, Math.max(5, Math.round((minutes * 0.35) / 5) * 5));
  let m = Math.round((minutes * 0.2) / 5) * 5;
  m = Math.min(25, Math.max(5, m));
  if (goal === 'Perdre du gras') m = Math.min(30, m + 5);
  else if (goal === 'Sèche de compétition') m = Math.min(35, m + 10);
  else if (goal === 'Remise en forme') m = Math.min(30, m + 5);
  else if (goal === 'Puissance') m = Math.max(5, m - 5);
  return m;
}

function buildProgramSkeleton(
  templates: DayTemplate[], pool: Exercise[], cardioPool: Exercise[],
  minutes: number, goal: string, level: string, recent: Set<string>
): DaySkeleton[] {
  const seenCount: Record<string, number> = {};
  const totalCount: Record<string, number> = {};
  templates.forEach((t) => { totalCount[t.name] = (totalCount[t.name] ?? 0) + 1; });
  const avoid = new Set<string>();
  const cardioUsed = new Set<string>();

  return templates.map((tpl, di) => {
    const variant = seenCount[tpl.name] ?? 0;
    seenCount[tpl.name] = variant + 1;
    const suffix = totalCount[tpl.name] > 1 ? ' ' + String.fromCharCode(65 + variant) : '';
    const name = `Jour ${di + 1} – ${tpl.name}${suffix} (${tpl.focus})`;

    const cardioMin = cardioMinutes(minutes, goal, tpl.light);
    const absCount = tpl.legs ? (minutes <= 45 ? 1 : 2) : 0;
    const absScheme = { sets: 3, reps: '12-20', rest: 45 };
    const budget = minutes - 5 - cardioMin - absCount * estMin(absScheme.sets, absScheme.rest);

    const chosen: SlotPlan[] = [];
    let used = 0;
    let firstCompoundDone = false;
    for (const slot of tpl.slots) {
      if (chosen.length >= 10) break;
      const role: Role =
        slot.mech === 'compound' ? 'compound' : slot.mech === 'isolation' ? 'isolation' : 'accessory';
      const first = role === 'compound' && !firstCompoundDone;
      const sc = schemeFor(goal, role, first, level, variant);
      const t = estMin(sc.sets, sc.rest);
      if (chosen.length >= 3 && used + t > budget) break;
      if (first) firstCompoundDone = true;
      chosen.push({ slot, role, sets: sc.sets, reps: sc.reps, rest: sc.rest, tempo: sc.tempo, cands: [] });
      used += t;
    }
    fitToBudget(chosen, budget);
    for (let k = 0; k < absCount; k++) {
      chosen.push({
        slot: SL('isolation', 'abdominals'), role: 'isolation',
        sets: absScheme.sets, reps: absScheme.reps, rest: absScheme.rest, tempo: '2-1-2', cands: [],
      });
    }

    for (const sp of chosen) {
      sp.cands = slotCandidates(pool, sp.slot, avoid, recent);
      sp.cands.forEach((e) => avoid.add(e.id));
    }

    const freshCardio = cardioPool.filter((e) => !cardioUsed.has(e.id) && !recent.has(e.id));
    const unusedCardio = cardioPool.filter((e) => !cardioUsed.has(e.id));
    const cc = shuffle(
      freshCardio.length >= 2 ? freshCardio : unusedCardio.length >= 1 ? unusedCardio : cardioPool
    ).slice(0, 6);
    if (cc[0]) cardioUsed.add(cc[0].id);
    return { name, tpl, slots: chosen, cardioMin, cardioCands: cc };
  });
}

function buildPicksPrompt(
  sk: DaySkeleton[], goal: string, level: string, gear: string, minutes: number, style: string
) {
  const body = sk
    .map((d, di) => {
      const lines = d.slots.map((sp, si) => {
        const kind = sp.role === 'compound' ? 'composé' : sp.role === 'accessory' ? 'accessoire' : 'isolation';
        const target = sp.slot.muscles.join('/') + (sp.slot.hint ? ` — ${sp.slot.hint}` : '');
        const opts = sp.cands
          .map((e, i) => `${i}=${e.name}${e.equipment ? ` [${e.equipment}]` : ''}`)
          .join(' ; ');
        return `  Emplacement ${si} (${kind}, ${target}) : ${opts}`;
      });
      return `Jour ${di} — ${d.tpl.name} (${d.tpl.focus})\n${lines.join('\n')}`;
    })
    .join('\n\n');

  return `Tu es un coach de musculation créatif, expert et prudent. Le programme est déjà structuré en journées et en emplacements. Pour CHAQUE emplacement, choisis UN exercice parmi les candidats proposés (donne son numéro).
Profil : objectif "${goal}", niveau ${level}, matériel "${gear}", séances de ${minutes} minutes.
Consignes de créativité et de qualité :
- ${style}
- Ne choisis JAMAIS deux fois le même exercice dans tout le programme.
- Varie les angles, les prises et les types de matériel (barre, haltères, câbles, machines), et inclus du travail unilatéral quand c'est pertinent.
- Dans une même journée, évite deux exercices presque identiques.
- Respecte le niveau : pas de mouvements trop techniques pour un débutant.
Réponds UNIQUEMENT en JSON valide, sans texte autour : {"days":[{"picks":[0,3,1]}]}
Il doit y avoir une entrée par jour (dans l'ordre) et un numéro par emplacement (dans l'ordre).

${body}`;
}

const HOLD_RE = /plank|\bhold\b|wall sit|carry|dead bug|bird dog/i;

function repsText(r: string) {
  return /s$/.test(r.trim()) ? r : `${r} reps`;
}

// Assemble le programme: choix de l'IA si valides, sinon choix parmi les candidats (plan B)
function assemblePlan(
  sk: DaySkeleton[], picks: any, pool: Exercise[]
): { plan: Day[]; ids: string[] } {
  const used = new Set<string>();
  const ids: string[] = [];
  const plan: Day[] = sk.map((d, di) => {
    const dayPicks: any[] = Array.isArray(picks?.days?.[di]?.picks) ? picks.days[di].picks : [];
    const items: Item[] = [];
    d.slots.forEach((sp, si) => {
      const p = Number(dayPicks[si]);
      let ex: Exercise | undefined = Number.isInteger(p) ? sp.cands[p] : undefined;
      if (!ex || used.has(ex.id)) ex = sp.cands.find((e) => !used.has(e.id));
      if (!ex) {
        ex = pool.find(
          (e) => sp.slot.muscles.includes(e.primaryMuscles[0] ?? '') && !used.has(e.id)
        );
      }
      if (!ex) return;
      used.add(ex.id);
      ids.push(ex.id);
      items.push({
        ex: slim(ex), sets: sp.sets,
        reps: HOLD_RE.test(ex.name) ? '30-45 s' : sp.reps, rest: sp.rest,
        tempo: HOLD_RE.test(ex.name) ? undefined : sp.tempo,
      });
    });
    const cex = d.cardioCands[0];
    if (cex) {
      items.push({ ex: slim(cex), sets: 1, reps: `${d.cardioMin} min`, cardio: true });
      ids.push(cex.id);
    }
    return { name: d.name, items };
  });
  return { plan, ids };
}
// ===== ENGINE END =====

// ---------- Séances enregistrées, calendrier, nutrition, voix ----------
type WorkoutEntry = {
  name: string; muscle: string; cardio?: boolean; minutes?: number; note?: string;
  sets: { weight: number; reps: number }[];
};
type Workout = {
  id: string; date: string; dayIdx: number; dayName: string;
  startedAt: number; endedAt: number; durationMin: number;
  totalReps: number; totalSets: number; volumeLb: number;
  rpe: number; load: number; kcal: number;
  entries: WorkoutEntry[]; note?: string;
};
type MealItem = { food: string; qty: string; kcal: number; p: number; c: number; f: number };
type Meal = { name: string; time: string; items: MealItem[] };
type MealPlan = { meals: Meal[]; tips: string[] };
type Targets = {
  bmr: number; tdee: number; kcal: number; protein: number; carbs: number; fat: number;
  waterL: number; note: string;
};

const RPE_LABELS: Record<number, string> = {
  1: 'Très, très facile', 2: 'Très facile', 3: 'Facile', 4: 'Assez facile', 5: 'Modérée',
  6: 'Un peu difficile', 7: 'Difficile', 8: 'Très difficile', 9: 'Presque maximale', 10: 'Effort maximal',
};

const MONTHS_FR = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];
const WEEKDAYS_FR = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const ACTIVITY = [
  { label: 'Sédentaire', desc: 'peu de mouvement', factor: 1.2 },
  { label: 'Légère', desc: '1 à 3 séances par semaine', factor: 1.375 },
  { label: 'Modérée', desc: '3 à 5 séances par semaine', factor: 1.55 },
  { label: 'Élevée', desc: '6 à 7 séances par semaine', factor: 1.725 },
];

const MEAL_STYLES = [
  'simples et rapides à préparer',
  'inspirés de la cuisine méditerranéenne',
  'québécois traditionnels, version allégée',
  'faciles à préparer à l\'avance (meal prep)',
  'riches en légumes et en fibres, avec des saveurs variées',
];

function fmtNum(n: number) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function prettyLong(dateStr: string) {
  const y = dateStr.slice(0, 4);
  const m = parseInt(dateStr.slice(5, 7), 10) - 1;
  const d = parseInt(dateStr.slice(8, 10), 10);
  return `${d} ${MONTHS_FR[m] ?? ''} ${y}`;
}

// Cases d'un mois (lundi en premier); null = case vide
function monthGrid(y: number, m: number): (string | null)[] {
  const startOffset = (new Date(y, m, 1).getDay() + 6) % 7;
  const dim = new Date(y, m + 1, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= dim; d++) {
    cells.push(`${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

// Calories estimées: MET (selon l'effort perçu) x poids x durée
function estimateKcal(durationMin: number, rpe: number, bodyLb: number) {
  const kg = bodyLb * 0.4536;
  const met = Math.min(6.5, Math.max(3.5, 3 + 0.35 * rpe));
  return Math.round(met * kg * (durationMin / 60));
}

// Cibles de nutrition (formule de Mifflin-St Jeor)
function calcNutrition(
  p: { sex: 'H' | 'F'; age: number; heightCm: number; bodyLb: number; factor: number },
  goal: string
): Targets {
  const kg = p.bodyLb * 0.4536;
  const bmr = 10 * kg + 6.25 * p.heightCm - 5 * p.age + (p.sex === 'H' ? 5 : -161);
  const tdee = bmr * p.factor;
  let kcal = tdee;
  let note = '';
  if (p.age < 18) {
    note = "Pour les moins de 18 ans, les besoins changent beaucoup : voici un apport d'entretien. Demande conseil à un professionnel.";
  } else if (goal === 'Prendre du muscle') {
    kcal = tdee * 1.1;
    note = 'Léger surplus (+10 %) pour soutenir la prise de muscle.';
  } else if (goal === 'Perdre du gras') {
    kcal = tdee * 0.8;
    note = 'Déficit modéré (−20 %), sans descendre sous un plancher de sécurité.';
  } else if (goal === 'Sèche de compétition') {
    kcal = tdee * 0.75;
    note = 'Déficit marqué (−25 %) pour une sèche : à suivre de près, et à ne pas prolonger trop longtemps.';
  } else if (goal === 'Endurance musculaire' || goal === 'Remise en forme') {
    kcal = tdee;
    note = "Apport d'entretien pour soutenir l'entraînement.";
  } else {
    kcal = tdee * 1.03;
    note = "Apport proche de l'entretien pour progresser en force.";
  }
  const floor = p.sex === 'H' ? 1500 : 1200;
  if (p.age >= 18 && kcal < floor) {
    kcal = floor;
    note += ' Plancher de sécurité appliqué.';
  }
  const protein = Math.round(kg * ((goal === 'Perdre du gras' || goal === 'Sèche de compétition') ? 2.1 : (goal === 'Devenir plus fort' || goal === 'Puissance') ? 1.8 : 1.9));
  const fat = Math.round(Math.max(kg * 0.7, (kcal * 0.25) / 9));
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return {
    bmr: Math.round(bmr), tdee: Math.round(tdee), kcal: Math.round(kcal),
    protein, carbs, fat, waterL: Math.round((kg * 35) / 100) / 10, note,
  };
}

// Voix du minuteur (synthèse vocale du téléphone)
function say(text: string) {
  try {
    Speech.stop();
    Speech.speak(text, { language: 'fr-CA', rate: 1.0 });
  } catch {}
}

function Tile(props: { label: string; value: string }) {
  return (
    <View style={styles.tile}>
      <Text style={styles.tileValue}>{props.value}</Text>
      <Text style={styles.tileLabel}>{props.label}</Text>
    </View>
  );
}

function WorkoutCard({ w }: { w: Workout }) {
  const end = new Date(w.endedAt);
  const hh = end.getHours();
  const mm = String(end.getMinutes()).padStart(2, '0');
  return (
    <View style={styles.panel}>
      <Text style={styles.wTitle}>{w.dayName}</Text>
      <Text style={styles.sub}>Terminée à {hh} h {mm}</Text>
      <View style={styles.tileGrid}>
        <Tile label="Durée" value={`${w.durationMin} min`} />
        <Tile label="Répétitions" value={fmtNum(w.totalReps)} />
        <Tile label="Poids total soulevé" value={`${fmtNum(w.volumeLb)} lb`} />
        <Tile label="Charge d'entraînement" value={`${fmtNum(w.load)} UA`} />
        <Tile label="Effort perçu" value={`${w.rpe}/10`} />
        <Tile label="Calories (≈)" value={`${fmtNum(w.kcal)} kcal`} />
      </View>
      <Text style={styles.wSub}>Résumé de la séance</Text>
      {w.entries.map((en, i) => (
        <View key={en.name + i} style={styles.wEntry}>
          <Text style={styles.wEntryName}>{en.name}</Text>
          <Text style={styles.wEntrySets}>
            {en.cardio
              ? `${en.minutes ?? 0} min`
              : en.sets.map((s) => (s.weight > 0 ? `${s.weight}×${s.reps}` : `${s.reps} reps`)).join('   ')}
          </Text>
        </View>
      ))}
      {w.note ? <Text style={styles.wNote}>📝 {w.note}</Text> : null}
    </View>
  );
}

function muscleLabel(m: string) {
  return MUSCLE_FR[m?.toLowerCase()] ?? m ?? 'Général';
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function prettyDate(d: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : d;
}

// Les anciennes séances (sans marque) comptent comme terminées
function isLogDone(l: SessionLog) {
  return l.done !== false;
}

function isThisWeek(dateStr: string) {
  if (!dateStr || dateStr === 'Ancienne séance') return false;
  const d = new Date(dateStr + 'T12:00:00');
  if (isNaN(d.getTime())) return false;
  const now = new Date();
  const diffDays = (now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays >= -1 && diffDays <= 7;
}

function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function calc1RM(weight: number, reps: number) {
  if (weight <= 0 || reps <= 0) return 0;
  if (reps === 1) return Math.round(weight);
  return Math.round(weight * (1 + reps / 30));
}

function getExerciseStats(logs: SessionLog[] | undefined) {
  if (!logs || logs.length === 0) return { bestWeight: 0, best1RM: 0, bestSet: '' };
  let bestWeight = 0;
  let best1RM = 0;
  let bestSet = '';
  for (const log of logs) {
    for (const s of log.sets) {
      if (s.weight > bestWeight) bestWeight = s.weight;
      const rm = calc1RM(s.weight, s.reps);
      if (rm > best1RM) {
        best1RM = rm;
        bestSet = `${s.weight} lb × ${s.reps}`;
      }
    }
  }
  return { bestWeight, best1RM, bestSet };
}

// Séries d'un exercice à une date, pour UNE journée précise du programme.
// (Deux journées peuvent partager un exercice: on ne les mélange pas.)
function logFor(logs: SessionLog[] | undefined, date: string, dIdx: number) {
  return (logs ?? []).find((l) => l.date === date && (l.day === undefined || l.day === dIdx));
}

function normalizeHistory(raw: any): History {
  if (!raw || typeof raw !== 'object') return {};
  const out: History = {};
  for (const key of Object.keys(raw)) {
    const val = raw[key];
    if (!Array.isArray(val) || val.length === 0) continue;
    if ('date' in val[0] && 'sets' in val[0]) {
      out[key] = val;
    } else {
      out[key] = [{ date: 'Ancienne séance', sets: val }];
    }
  }
  return out;
}

// Tempo = secondes de descente - pause - montée (ex. 3-1-1)
function tempoFor(item: Item) {
  return item.tempo ?? (item.ex.mechanic === 'compound' ? '3-1-1' : '2-1-2');
}

// Le titre d'une vidéo correspond-il à l'exercice cherché ?
function titleMatches(title: string, name: string) {
  const norm = (s: string) =>
    s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ');
  const EQ = ['barbell', 'dumbbell', 'cable', 'smith', 'kettlebell'];
  const stop = new Set([
    'the', 'and', 'with', 'for', 'grip', 'neutral', 'medium', 'standing', 'seated',
    ...EQ,
  ]);
  const t = norm(title);
  const n = norm(name);
  // Même matériel: une vidéo aux haltères ne convient pas à un exercice à la barre
  const nameEq = EQ.filter((e) => n.includes(e));
  const titleEq = EQ.filter((e) => t.includes(e));
  if (nameEq.length > 0 && titleEq.length > 0 && !nameEq.some((e) => titleEq.includes(e))) {
    return false;
  }
  const tokens = n.split(/\s+/).filter((w) => w.length >= 3 && !stop.has(w));
  if (tokens.length === 0) return true;
  const VAR = ['incline', 'decline', 'close', 'wide', 'reverse', 'single', 'one', 'lying', 'front', 'overhead',
    'sumo', 'romanian', 'stiff', 'hammer', 'preacher', 'concentration', 'bent', 'upright', 'behind', 'goblet',
    'bulgarian', 'split', 'hack', 'pullover', 'skull', 'kickback', 'zottman', 'arnold', 'sissy', 'landmine',
    'machine', 'assisted', 'weighted', 'jump', 'pause', 'face', 'hip', 'glute', 'calf', 'leg', 'neck'];
  const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
  const tw = words(t);
  const nw = words(n);
  const has = (ws: Set<string>, v: string) => ws.has(v) || ws.has(v + 's');
  for (const v of VAR) {
    if (has(nw, v) !== has(tw, v)) return false;
  }
  const hits = tokens.filter((w) => t.includes(w.replace(/s$/, ''))).length;
  const allow = tokens.length >= 5 ? 1 : 0;
  return hits >= Math.max(1, tokens.length - allow);
}

function slim(ex: Exercise): Exercise {
  return {
    id: ex.id, name: ex.name, primaryMuscles: ex.primaryMuscles,
    equipment: ex.equipment, category: ex.category, level: ex.level,
    images: ex.images, mechanic: ex.mechanic ?? null,
  };
}

function candidates(all: Exercise[], gear: string, level: string) {
  const levels =
    level === 'Débutant' ? ['beginner']
    : level === 'Intermédiaire' ? ['beginner', 'intermediate']
    : ['beginner', 'intermediate', 'expert'];
  return all.filter((e) => {
    if (e.category !== 'strength') return false;
    if (!levels.includes(e.level)) return false;
    if (gear === 'Poids du corps') return e.equipment === 'body only';
    if (gear === 'Haltères seulement')
      return e.equipment === 'dumbbell' || e.equipment === 'body only';
    return e.equipment !== 'foam roll';
  });
}

function cardioCandidates(all: Exercise[], gear: string) {
  const cardio = all.filter((e) => e.category === 'cardio');
  if (gear === 'Gym complet') return cardio;
  const light = cardio.filter(
    (e) => !e.equipment || e.equipment === 'body only' || e.equipment === 'other'
  );
  return light.length > 0 ? light : cardio;
}

function suggest(logs: SessionLog[] | undefined, range: string) {
  if (!logs || logs.length === 0) return null;
  const lastLog = logs[logs.length - 1];
  const last = lastLog.sets;
  if (!last || last.length === 0) return null;

  const parts = range.split('-').map((p) => parseInt(p, 10));
  const low = parts[0] || 8;
  const top = parts[parts.length - 1] || 12;
  const weight = Math.max(...last.map((s) => s.weight));
  const minReps = Math.min(...last.map((s) => s.reps));
  const allTopReps = last.every((s) => s.reps >= top);
  const anyHard = last.some((s) => s.effort === 'dur');
  const allEasy = last.every((s) => s.effort === 'facile');

  if (allTopReps) {
    if (allEasy) {
      const jump = weight >= 60 ? 10 : 5;
      return {
        weight: weight + jump,
        targetReps: low,
        text: `C'était facile ! Monte à ${weight + jump} lb et reprends à ${low} reps`,
      };
    }
    if (anyHard) {
      return {
        weight,
        targetReps: top,
        text: `Objectif atteint mais dur : consolide à ${weight} lb avant de monter`,
      };
    }
    return {
      weight: weight + 5,
      targetReps: low,
      text: `Beau travail ! Monte à ${weight + 5} lb et reprends à ${low} reps`,
    };
  }

  if (anyHard) {
    return {
      weight,
      targetReps: minReps,
      text: `Effort élevé : reste à ${weight} lb et essaie de maintenir ${minReps} à ${minReps + 1} reps`,
    };
  }
  return {
    weight,
    targetReps: minReps + 1,
    text: `Reste à ${weight} lb et vise ${minReps + 1} reps`,
  };
}
function ExerciseVisual({
  images, name, photoUri, isThumb, onPlay,
}: {
  images: string[]; name: string; photoUri?: string; isThumb?: boolean; onPlay?: () => void;
}) {
  const [frame, setFrame] = useState(0);
  const animate = !photoUri && !!images && images.length >= 2;

  useEffect(() => {
    setFrame(0);
    if (!animate) return;
    const interval = setInterval(() => {
      setFrame((prev) => (prev === 0 ? 1 : 0));
    }, 800);
    return () => clearInterval(interval);
  }, [images, animate]);

  const currentImg = images && images.length > 0 ? images[frame] ?? images[0] : null;

  return (
    <View style={styles.visualWrap}>
      {photoUri ? (
        <Pressable style={styles.photoBox} onPress={isThumb ? onPlay : undefined}>
          <Image
            source={{ uri: photoUri }}
            style={styles.photo}
            resizeMode={isThumb ? 'cover' : 'contain'}
          />
          {isThumb && (
            <View style={styles.playBadge}>
              <Text style={styles.playBadgeText}>▶ Voir la vidéo</Text>
            </View>
          )}
        </Pressable>
      ) : currentImg ? (
        <View style={styles.photoBox}>
          <Image
            source={{ uri: /^https?:/.test(currentImg) ? currentImg : BASE + 'exercises/' + currentImg }}
            style={styles.photo}
            resizeMode="contain"
          />
          {images.length > 1 && (
            <View style={styles.animBadge}>
              <Text style={styles.animBadgeText}>
                {frame === 0 ? '● Départ' : '● Mouvement'}
              </Text>
            </View>
          )}
        </View>
      ) : (
        <View style={styles.noImgBox}>
          <Text style={styles.noImgIcon}>🏋️</Text>
          <Text style={styles.noImgText}>
            Pas d'aperçu pour ce mouvement. Ajoute ta photo ci-dessous, ou touche le bouton vidéo.
          </Text>
        </View>
      )}
    </View>
  );
}

function NoteBox(props: { value: string; onChange: (t: string) => void }) {
  return (
    <View style={styles.noteBox}>
      <Text style={styles.noteTitle}>📝 NOTE (ex.: numéro de machine)</Text>
      <TextInput
        style={styles.noteInput}
        value={props.value}
        onChangeText={props.onChange}
        placeholder="Ex.: Machine #14, siège au cran 4"
        placeholderTextColor={C.muted}
        multiline
      />
    </View>
  );
}

// Petit pont: l'écran courant et le moyen de changer d'écran (pour la barre du bas)
const NAV: { screen: string; unread: number; go: (s: ScreenName) => void } = { screen: '', unread: 0, go: () => {} };
const NAV_SCREENS = ['program', 'day', 'calendar', 'nutrition', 'stats', 'menu'];
const NAV_ITEMS: { k: ScreenName; icon: string; label: string }[] = [
  { k: 'program', icon: '🏠', label: 'Accueil' },
  { k: 'calendar', icon: '📅', label: 'Calendrier' },
  { k: 'nutrition', icon: '🍎', label: 'Nutrition' },
  { k: 'stats', icon: '📊', label: 'Progrès' },
  { k: 'chat', icon: '💬', label: 'Messages' },
];

function Screen(props: { children: ReactNode; scroll?: boolean; mark?: boolean; footer?: ReactNode; header?: ReactNode }) {
  const { children, scroll, mark = true, footer, header } = props;
  const showNav = NAV_SCREENS.includes(NAV.screen);
  const active: string = NAV.screen === 'day' ? 'program' : NAV.screen;
  return (
    <View style={styles.root}>
      {mark && <Image source={FOND} style={styles.watermark} resizeMode="cover" />}
      {header && <View style={styles.headerBar}>{header}</View>}
      {scroll ? (
        <ScrollView contentContainerStyle={[styles.content, header ? { paddingTop: 6 } : null]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, { flex: 1 }]}>{children}</View>
      )}
      {footer && <View style={styles.footerBar}>{footer}</View>}
      {showNav && (
        <View style={styles.navBar}>
          {NAV_ITEMS.map((it) => (
            <Pressable
              key={it.k}
              style={[styles.navItem, active === it.k && styles.navItemOn]}
              onPress={() => NAV.go(it.k)}
            >
              <Text style={styles.navIcon}>{it.icon}</Text>
              {it.k === 'chat' && NAV.unread > 0 && (
                <View style={{ position: 'absolute', top: 0, right: 14, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.red, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
                  <Text style={{ color: '#fff', fontSize: 11, fontWeight: '900' }}>{NAV.unread}</Text>
                </View>
              )}
              <Text style={[styles.navLabel, active === it.k && styles.navLabelOn]}>{it.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function Choice(props: {
  label: string; options: string[]; value: string; onChange: (v: string) => void;
}) {
  return (
    <View style={{ marginBottom: 22 }}>
      <Text style={styles.label}>{props.label}</Text>
      <View style={styles.chips}>
        {props.options.map((o) => {
          const on = props.value === o;
          return (
            <Pressable
              key={o}
              onPress={() => props.onChange(o)}
              style={[styles.chip, on && styles.chipOn]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{o}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Dropdown(props: {
  label: string; options: string[]; value: string; onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginBottom: 22 }}>
      <Text style={styles.label}>{props.label}</Text>
      <Pressable onPress={() => setOpen(!open)} style={[styles.chip, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderRadius: 14, paddingVertical: 14 }]}>
        <Text style={styles.chipText}>{props.value}</Text>
        <Text style={styles.chipText}>{open ? '▲' : '▼'}</Text>
      </Pressable>
      {open && (
        <View style={{ marginTop: 6 }}>
          {props.options.map((o) => {
            const on = props.value === o;
            return (
              <Pressable key={o} onPress={() => { props.onChange(o); setOpen(false); }}
                style={[styles.chip, on && styles.chipOn, { borderRadius: 12, marginBottom: 6, paddingVertical: 12 }]}>
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{o}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

function AppMain() {
  const [all, setAll] = useState<Exercise[]>([]);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [screen, setScreen] = useState<ScreenName>('profile');

  const [goal, setGoal] = useState(GOALS[0]);
  const [days, setDays] = useState('3');
  const [gear, setGear] = useState(GEAR[0]);
  const [level, setLevel] = useState(LEVELS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [plan, setPlan] = useState<Day[]>([]);
  const [progName, setProgName] = useState('');
  const [portalProgs, setPortalProgs] = useState<any[]>([]);
  const [curProgId, setCurProgId] = useState('');
  const [portalNutris, setPortalNutris] = useState<any[]>([]);
  const [curNutriId, setCurNutriId] = useState('');
  const [localProgs, setLocalProgs] = useState<{ id: string; name: string; plan: Day[] }[]>([]);
  const [curLocalId, setCurLocalId] = useState('');
  const [openProg, setOpenProg] = useState('');
  const [progsMsg, setProgsMsg] = useState('');
  const [localNutris, setLocalNutris] = useState<{ id: string; name: string; plan: MealPlan }[]>([]);
  const [curLocalNId, setCurLocalNId] = useState('');
  const [openNutri, setOpenNutri] = useState('');
  const [nutrisMsg, setNutrisMsg] = useState('');
  const [dayIdx, setDayIdx] = useState(0);
  const [nextIdx, setNextIdx] = useState(0); // prochaine séance à faire (sauvegardée)
  const [current, setCurrent] = useState<Item | null>(null);
  const [weight, setWeight] = useState('');
  const [reps, setReps] = useState('');
  const [sets, setSets] = useState<SetEntry[]>([]);
  const [history, setHistory] = useState<History>({});
  const [restLeft, setRestLeft] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const [editIdx, setEditIdx] = useState(0);
  const [editSets, setEditSets] = useState('');
  const [editReps, setEditReps] = useState('');
  const [editRest, setEditRest] = useState('90');
  const [editTempo, setEditTempo] = useState('');
  const [histOpen, setHistOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false); // photo / lien de l'écran exercice
  const [pEmail, setPEmail] = useState('');
  const [pPass, setPPass] = useState('');
  const [pLogged, setPLogged] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [pBusy, setPBusy] = useState(false);
  const [pMsg, setPMsg] = useState('');
  const [chatMsgs, setChatMsgs] = useState<any[]>([]);
  const [chatText, setChatText] = useState('');
  const [chatInfo, setChatInfo] = useState('');
  const [chatUnread, setChatUnread] = useState(0);
  const chatPid = useRef('');
  const chatIsCoach = useRef(false);
  const chatScroll = useRef<ScrollView>(null);
  const [autoMode, setAutoMode] = useState(false); // lecture automatique de la séance
  const [noteOpen, setNoteOpen] = useState(false);
  const [extraKey, setExtraKey] = useState('');
  const [editSaved, setEditSaved] = useState(false);
  const [cands, setCands] = useState<Record<string, { id: string; title: string; ch: string }[]>>({});
  const [candPos, setCandPos] = useState<Record<string, number>>({});
  const [vidTried, setVidTried] = useState('');
  const [savedHiddenId, setSavedHiddenId] = useState('');
  const [curVid, setCurVid] = useState<Record<string, string>>({});
  const [pickList, setPickList] = useState<{ id: string; title: string; thumb: string; ch: string }[] | null>(null);
  const [pickBusy, setPickBusy] = useState(false);
  NAV.screen = screen;
  NAV.go = (s) => setScreen(s);
  NAV.unread = chatUnread;
  const [adaptFull, setAdaptFull] = useState(true);
  const channelCache = useRef<Record<string, string>>({});
  const channelsLoaded = useRef(false);
  const [pickerMode, setPickerMode] = useState<PickerMode>('replace');
  const [query, setQuery] = useState('');
  const [crash, setCrash] = useState<{ msg: string; stack: string; at: number } | null>(null);
  const [pickerMuscle, setPickerMuscle] = useState('');
  const [returnTo, setReturnTo] = useState<ScreenName>('day');
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [ytThumbs, setYtThumbs] = useState<Record<string, string>>({});
  const mediaLoaded = useRef<Set<string>>(new Set());
  const thumbTried = useRef<Set<string>>(new Set());
  const [vlinks, setVlinks] = useState<Record<string, string>>({});
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const autoTried = useRef<Set<string>>(new Set());

  const [coachBusy, setCoachBusy] = useState(false);
  const [coachNote, setCoachNote] = useState('');
  const [adaptText, setAdaptText] = useState('');
  const [adaptBusy, setAdaptBusy] = useState(false);
  const [adaptAreas, setAdaptAreas] = useState<string[]>([]);
  const [adaptOpts, setAdaptOpts] = useState<string[]>([]);
  const [adaptError, setAdaptError] = useState('');
  const [adaptInfo, setAdaptInfo] = useState<AdaptInfo | null>(null);
  const [minutes, setMinutes] = useState(60);
  const [voiceOn, setVoiceOn] = useState(true);
  const prevRest = useRef<number | null>(null);
  const [videos, setVideos] = useState<Record<string, string>>({});
  const [ytBusy, setYtBusy] = useState(false);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [rpe, setRpe] = useState(7);
  const [finishNote, setFinishNote] = useState('');
  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [calSel, setCalSel] = useState(todayStr());
  const [nSex, setNSex] = useState<'H' | 'F'>('H');
  const [nAge, setNAge] = useState('');
  const [nHeight, setNHeight] = useState('');
  const [nWeight, setNWeight] = useState('');
  const [nActivity, setNActivity] = useState(2);
  const [nMeals, setNMeals] = useState(4);
  const [nPrefs, setNPrefs] = useState('');
  const [nPlan, setNPlan] = useState<MealPlan | null>(null);
  const [nBusy, setNBusy] = useState(false);
  const [nError, setNError] = useState('');

  useEffect(() => {
    if (restLeft === null || restLeft <= 0) return;
    const timer = setInterval(() => {
      setRestLeft((prev) => (prev !== null && prev > 1 ? prev - 1 : null));
    }, 1000);
    return () => clearInterval(timer);
  }, [restLeft]);

  // La grande carte « Séance adaptée » ne s'affiche qu'une fois: ensuite, seulement le bouton Annuler
  useEffect(() => {
    if (screen !== 'day' && screen !== 'adapt') setAdaptFull(false);
  }, [screen]);

  // Voix du minuteur: "Soyez prêt" à 10 secondes, puis 3, 2, 1, zéro
  useEffect(() => {
    const prev = prevRest.current;
    prevRest.current = restLeft;
    if (!voiceOn) return;
    if (restLeft === 10) say('Soyez prêt');
    else if (restLeft === 3) say('Trois');
    else if (restLeft === 2) say('Deux');
    else if (restLeft === 1) say('Un');
    else if (restLeft === null && prev === 1) say('Zéro. C’est parti !');
  }, [restLeft]);

  // Bouton retour d'Android: revient à l'écran précédent au lieu de fermer l'app
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'exercise') { setRestLeft(null); setScreen('day'); return true; }
      if (screen === 'edit') { setScreen(returnTo); return true; }
      if (screen === 'picker') { setScreen(pickerMode === 'replace' ? 'edit' : returnTo); return true; }
      if (screen === 'builder') {
        setScreen(plan.some((d) => d.items.length > 0) ? 'program' : 'profile');
        return true;
      }
      if (screen === 'adapt') { setScreen('day'); return true; }
      if (screen === 'finish') { setScreen('day'); return true; }
      if (screen === 'portal' && welcome) return true;
      if (screen === 'calendar' || screen === 'nutrition' || screen === 'portal' || screen === 'chat' || screen === 'myprogs' || screen === 'mynutris' || screen === 'menu') { setScreen('program'); return true; }
      if (screen === 'day' || screen === 'stats') { setScreen('program'); return true; }
      if (screen === 'profile' && plan.length > 0) { setScreen('program'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [screen, pickerMode, plan, returnTo, welcome]);

  useEffect(() => {
    fetch(BASE + 'dist/exercises.json')
      .then((r) => r.json())
      .then((data) => { setAll(mergeLibrary(data)); setLoading(false); })
      .catch(() => {
        setAll(mergeLibrary([]));
        setError('Base d\'exercices en ligne indisponible : seuls les mouvements intégrés sont disponibles (sans images).');
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const p = await AsyncStorage.getItem(PLAN_KEY);
        try { const pnm = await AsyncStorage.getItem(PROGNAME_KEY); if (pnm) setProgName(pnm); } catch {}
        const h = await AsyncStorage.getItem(HIST_KEY);
        const n = await AsyncStorage.getItem(NOTES_KEY);
        if (h) setHistory(normalizeHistory(JSON.parse(h)));
        if (n) {
          const pn = JSON.parse(n);
          if (pn && typeof pn === 'object') setNotes(pn);
        }
        let savedNext: number | null = null;
        let wList: Workout[] = [];
        try {
          const sRaw = await AsyncStorage.getItem(SETTINGS_KEY);
          const wRaw = await AsyncStorage.getItem(WORKOUTS_KEY);
          const vRaw = await AsyncStorage.getItem(VIDEOS_KEY);
          const rRaw = await AsyncStorage.getItem(RECENT_KEY);
          const nuRaw = await AsyncStorage.getItem(NUTRI_KEY);
          const vlRaw = await AsyncStorage.getItem(VLINKS_KEY);
          if (sRaw) {
            const s = JSON.parse(sRaw);
            if (typeof s.voiceOn === 'boolean') setVoiceOn(s.voiceOn);
            if (GOALS.includes(s.goal)) setGoal(s.goal);
            if (DAYS.includes(s.days)) setDays(s.days);
            if (GEAR.includes(s.gear)) setGear(s.gear);
            if (LEVELS.includes(s.level)) setLevel(s.level);
            if (typeof s.minutes === 'number' && s.minutes >= 20 && s.minutes <= 240) setMinutes(s.minutes);
            if (typeof s.nextIdx === 'number' && s.nextIdx >= 0) {
              savedNext = s.nextIdx;
              setNextIdx(s.nextIdx);
              setDayIdx(s.nextIdx);
            }
          }
          if (wRaw) {
            const w = JSON.parse(wRaw);
            if (Array.isArray(w)) {
              setWorkouts(w);
              wList = w;
            }
          }
          if (vRaw) {
            const v = JSON.parse(vRaw);
            if (v && typeof v === 'object') setVideos(v);
          }
          if (vlRaw) {
            const vl = JSON.parse(vlRaw);
            if (vl && typeof vl === 'object') setVlinks(vl);
          }
          if (rRaw) {
            const r = JSON.parse(rRaw);
            if (Array.isArray(r)) setRecentIds(r);
          }
          if (nuRaw) {
            const nu = JSON.parse(nuRaw);
            if (nu.sex === 'H' || nu.sex === 'F') setNSex(nu.sex);
            if (typeof nu.age === 'string') setNAge(nu.age);
            if (typeof nu.height === 'string') setNHeight(nu.height);
            if (typeof nu.weight === 'string') setNWeight(nu.weight);
            if (typeof nu.activity === 'number') setNActivity(nu.activity);
            if (typeof nu.meals === 'number') setNMeals(nu.meals);
            if (typeof nu.prefs === 'string') setNPrefs(nu.prefs);
            if (nu.plan && Array.isArray(nu.plan.meals)) setNPlan(nu.plan);
          }
        } catch {}
        if (p) {
          const parsed = JSON.parse(p);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setPlan(parsed);
            setScreen('program');
            // Séries d'aujourd'hui sans journée: on les rattache à la 1re journée qui contient l'exercice
            const todayKey0 = todayStr();
            setHistory((prev) => {
              const out: History = { ...prev };
              for (const exId of Object.keys(out)) {
                out[exId] = out[exId].map((l) => {
                  if (l.date !== todayKey0 || l.day !== undefined) return l;
                  const di = parsed.findIndex((d: Day) => d.items.some((it) => it.ex.id === exId));
                  return di >= 0 ? { ...l, day: di } : l;
                });
              }
              return out;
            });
            // Anciennes données sans "prochaine séance": on la déduit de la dernière séance enregistrée
            if (savedNext === null && wList.length > 0) {
              const latest = wList.reduce((a, b) => (b.endedAt > a.endedAt ? b : a));
              const n = (latest.dayIdx + 1) % parsed.length;
              setNextIdx(n);
              setDayIdx(n);
            }
          }
        }
      } catch {}
      try {
        const pl = await AsyncStorage.getItem(PLAN_KEY);
        const has = !!pl && Array.isArray(JSON.parse(pl)) && JSON.parse(pl).length > 0;
        const skipped = await AsyncStorage.getItem(WELCOME_SKIP_KEY);
        if (!has && !skipped) { setWelcome(true); setScreen('portal'); }
      } catch {}
      try {
        const m = await AsyncStorage.getItem(MODEL_KEY);
        if (m) {
          const o = JSON.parse(m);
          // On ne garde le modèle mémorisé que si MODEL n'a pas été changé dans le code
          if (o?.base === MODEL && typeof o?.model === 'string') activeModel = o.model;
        }
      } catch {}
      try {
        const lastErr = await AsyncStorage.getItem(LAST_ERR_KEY);
        if (lastErr) {
          setCrash(JSON.parse(lastErr));
          await AsyncStorage.removeItem(LAST_ERR_KEY);
        }
      } catch {}
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(PLAN_KEY, JSON.stringify(plan)).catch(() => {});
  }, [plan, ready]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(HIST_KEY, JSON.stringify(history)).catch(() => {});
  }, [history, ready]);

  useEffect(() => {
    if (!ready) return;
    const clean: Record<string, string> = {};
    for (const k of Object.keys(notes)) {
      if ((notes[k] ?? '').trim() !== '') clean[k] = notes[k];
    }
    AsyncStorage.setItem(NOTES_KEY, JSON.stringify(clean)).catch(() => {});
  }, [notes, ready]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ voiceOn, goal, days, gear, level, minutes, nextIdx })
    ).catch(() => {});
  }, [voiceOn, goal, days, gear, level, minutes, nextIdx, ready]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(WORKOUTS_KEY, JSON.stringify(workouts)).catch(() => {});
  }, [workouts, ready]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(VIDEOS_KEY, JSON.stringify(videos)).catch(() => {});
  }, [videos, ready]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(VLINKS_KEY, JSON.stringify(vlinks)).catch(() => {});
  }, [vlinks, ready]);

  // Photos (la mienne ou l'image enregistrée depuis YouTube): chargées à la demande depuis la mémoire
  useEffect(() => {
    if (screen !== 'exercise' || !current) return;
    loadMedia(current.ex.id);
  }, [screen, current?.ex.id]);

  // Liste d'une journée: on charge les visuels de tous ses exercices
  useEffect(() => {
    if (screen !== 'day') return;
    const d = plan[dayIdx];
    if (!d) return;
    d.items.forEach((it) => loadMedia(it.ex.id));
  }, [screen, dayIdx, plan]);

  // Exercice sans image: on va chercher sa vidéo une fois, puis on enregistre l'image du mouvement
  useEffect(() => {
    if (screen !== 'exercise' || !current) return;
    const ex = current.ex;
    if (ex.images.length > 0 || videos[ex.id] || vlinks[ex.id] || photos[ex.id]) return;
    if (!YT_KEY || YT_KEY.startsWith('COLLE')) return;
    if (autoTried.current.has(ex.id)) return;
    autoTried.current.add(ex.id);
    fetchVideoId(ex).then((r) => {
      if (r.id) {
        const id = r.id;
        setVideos((prev) => ({ ...prev, [ex.id]: id }));
        saveYtThumb(ex.id, id);
      }
    });
  }, [screen, current?.ex.id, photos[current?.ex.id ?? ''], vlinks[current?.ex.id ?? '']]);

  // Vidéo déjà connue (anciennes versions) mais image pas encore enregistrée: on l'enregistre
  useEffect(() => {
    if (screen !== 'exercise' || !current) return;
    const ex = current.ex;
    const vid = videos[ex.id];
    if (ex.images.length > 0 || !vid || photos[ex.id] || vlinks[ex.id]) return;
    if (ytThumbs[ex.id] !== '') return; // pas encore chargée, ou déjà enregistrée
    saveYtThumb(ex.id, vid);
  }, [screen, current?.ex.id, videos, ytThumbs, photos]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(RECENT_KEY, JSON.stringify(recentIds)).catch(() => {});
  }, [recentIds, ready]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(
      NUTRI_KEY,
      JSON.stringify({
        sex: nSex, age: nAge, height: nHeight, weight: nWeight,
        activity: nActivity, meals: nMeals, prefs: nPrefs, plan: nPlan,
      })
    ).catch(() => {});
  }, [nSex, nAge, nHeight, nWeight, nActivity, nMeals, nPrefs, nPlan, ready]);

  async function callGemini(prompt: string, attempts = 2, temperature?: number) {
    let lastErr: Error = new Error('Erreur inconnue');
    let switched = false;
    for (let i = 0; i < attempts; i++) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${activeModel}:generateContent`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-goog-api-key': GEMINI_KEY,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig:
                temperature !== undefined
                  ? { responseMimeType: 'application/json', temperature }
                  : { responseMimeType: 'application/json' },
            }),
          }
        );
        let data: any = null;
        try {
          data = await res.json();
        } catch {}
        if (!res.ok) {
          const msg: string = data?.error?.message ?? '';
          let friendly = `Erreur Gemini (${res.status}). ${msg}`;
          if (res.status === 400 && /api key/i.test(msg)) {
            friendly = 'Clé Gemini invalide. Vérifie GEMINI_KEY tout en haut de index.tsx.';
          } else if (res.status === 403) {
            friendly = 'Clé Gemini refusée (403). Crée une nouvelle clé dans AI Studio.';
          } else if (res.status === 404) {
            if (!switched) {
              switched = true;
              const alt = await findAvailableModel(activeModel);
              if (alt) {
                activeModel = alt;
                AsyncStorage.setItem(MODEL_KEY, JSON.stringify({ base: MODEL, model: alt })).catch(() => {});
                const sw: any = new Error('switch');
                sw.switchModel = true;
                throw sw;
              }
            }
            friendly = `Le modèle « ${activeModel} » est introuvable et aucun autre n'a été trouvé. Change MODEL tout en haut de index.tsx.`;
          } else if (res.status === 429) {
            friendly = 'Limite gratuite de Gemini atteinte. Attends une minute et réessaie.';
          } else if (res.status >= 500) {
            friendly = 'Gemini est surchargé en ce moment. Réessaie dans un instant.';
          }
          const err: any = new Error(friendly);
          err.retry = res.status === 429 || res.status >= 500;
          throw err;
        }
        const text: string = (data?.candidates?.[0]?.content?.parts ?? [])
          .map((p: any) => p.text ?? '')
          .join('');
        const start = text.indexOf('{');
        const end = text.lastIndexOf('}');
        if (start < 0 || end < 0) {
          const err: any = new Error("Réponse de l'IA illisible.");
          err.retry = true;
          throw err;
        }
        return JSON.parse(text.slice(start, end + 1));
      } catch (e: any) {
        if (e?.switchModel) { i--; continue; }
        lastErr = e instanceof Error ? e : new Error(String(e));
        const transient =
          e?.retry === true ||
          e instanceof SyntaxError ||
          /Network request failed/i.test(String(e?.message));
        if (!transient || i === attempts - 1) break;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (/Network request failed/i.test(lastErr.message)) {
      lastErr = new Error('Pas de connexion internet.');
    }
    throw lastErr;
  }
  async function generate() {
    setBusy(true);
    setError('');
    setCoachNote('');
    try {
      const pool = candidates(all, gear, level);
      if (pool.length < 10) throw new Error("Pas assez d'exercices pour ces choix.");
      const cardioPool = cardioCandidates(all, gear);
      const nDays = parseInt(days, 10) || 3;
      const templates = chooseSplit(nDays);
      const recent = new Set<string>(recentIds);
      const skeleton = buildProgramSkeleton(templates, pool, cardioPool, minutes, goal, level, recent);

      // L'IA choisit les exercices parmi les candidats; sinon, plan B: choix mélangé de l'app
      let picks: any = null;
      try {
        const style = STYLE_HINTS[Math.floor(Math.random() * STYLE_HINTS.length)];
        picks = await callGemini(
          buildPicksPrompt(skeleton, goal, level, gear, minutes, style), 2, 1.0
        );
      } catch {
        picks = null;
      }

      const { plan: result, ids } = assemblePlan(skeleton, picks, pool);
      if (result.length === 0 || result.every((d) => d.items.length === 0)) {
        throw new Error('Programme vide, réessaie.');
      }
      setPlan(result);
      { const nm = `${goal} · ${result.length} jour${result.length > 1 ? 's' : ''}`; setProgName(nm); AsyncStorage.setItem(PROGNAME_KEY, nm).catch(() => {}); setCurProgId(''); portalSaveStore({ lastKey: '', programId: '' });
        const lid = 'loc' + Date.now();
        setLocalProgs((prev) => { const nx = [{ id: lid, name: nm, plan: result }, ...prev].slice(0, 6); AsyncStorage.setItem(LOCALPROGS_KEY, JSON.stringify(nx)).catch(() => {}); return nx; });
        setCurLocalId(lid); AsyncStorage.setItem(CURLOCAL_KEY, lid).catch(() => {}); }
      setRecentIds([...ids, ...recentIds].slice(0, 160));
      setAdaptInfo(null);
      setDayIdx(0);
      setNextIdx(0);
      if (!picks) {
        setCoachNote(
          "Programme créé avec l'algorithme de l'app (l'IA n'a pas répondu). Tu peux régénérer pour une autre version."
        );
      }
      setScreen('program');
    } catch (e: any) {
      setError(e?.message ?? 'Quelque chose a mal tourné.');
    }
    setBusy(false);
  }

  async function tuneProgramWithAI() {
    if (all.length === 0 || plan.length === 0) return;
    setCoachBusy(true);
    try {
      const list = candidates(all, gear, level);
      const catalogue = list
        .map((e, i) => `${i}|${e.name}|${e.primaryMuscles[0] ?? ''}`)
        .join('\n');

      const currentSummary = plan.map((d, di) => ({
        dayIndex: di,
        name: d.name,
        exercises: d.items
          .filter((it) => !it.cardio)
          .map((it) => {
            const logs = history[it.ex.id] ?? [];
            const last = logs[logs.length - 1];
            return {
              name: it.ex.name,
              muscle: it.ex.primaryMuscles[0] ?? '',
              sets: it.sets,
              reps: it.reps,
              lastPerf: last
                ? last.sets.map((s) => `${s.weight}lb x ${s.reps} (${s.effort ?? 'bien'})`).join(', ')
                : 'Aucune donnée récente',
            };
          }),
      }));

      const prompt = `Tu es un coach IA expert en musculation et récupération. Analyse le programme actuel de l'utilisateur et ses dernières performances + efforts ressentis (facile, bien, dur).
Ajuste intelligemment le programme pour la semaine prochaine :
- Si un exercice était noté "dur" partout ou stagne, réduis légèrement le volume (ex: 3 -> 2 séries) ou remplace-le par une variante moins taxante du catalogue.
- Si un exercice était "facile", augmente légèrement les séries (ex: 3 -> 4) ou passe sur une variante plus stimulante.
- Garde la structure globale des ${plan.length} jours.
Réponds UNIQUEMENT avec du JSON valide :
{"summary":"Explication courte en français (2 phrases max) des ajustements faits","days":[{"name":"Jour 1 - ...","exercises":[{"n":12,"sets":3,"reps":"8-12"}]}]}

Programme et performances actuelles :
${JSON.stringify(currentSummary)}

Catalogue de musculation (n|nom|muscle) :
${catalogue}`;

      const json = await callGemini(prompt);
      if (!Array.isArray(json.days) || json.days.length === 0) {
        throw new Error('Réponse IA invalide.');
      }

      const updated: Day[] = json.days.map((d: any, di: number) => {
        const oldDay = plan[di];
        const cardioItems = oldDay ? oldDay.items.filter((it) => it.cardio) : [];
        const seen = new Set<number>();
        const items: Item[] = [];
        for (const x of d.exercises ?? []) {
          const ex = list[x.n];
          if (!ex || seen.has(x.n)) continue;
          seen.add(x.n);
          items.push({ ex: slim(ex), sets: Number(x.sets) || 3, reps: String(x.reps ?? '8-12') });
        }
        return {
          name: String(d.name || oldDay?.name || `Jour ${di + 1}`),
          items: items.length > 0 ? [...items, ...cardioItems] : oldDay?.items ?? [],
        };
      });

      setPlan(updated);
      setCoachNote(String(json.summary ?? 'Programme optimisé selon ta récupération !'));
    } catch (e: any) {
      Alert.alert('Coach IA', e?.message ?? "Impossible d'ajuster le programme pour le moment.");
    }
    setCoachBusy(false);
  }

  function undoAdapt() {
    if (!adaptInfo) return;
    setPlan(plan.map((d, i) => (i === adaptInfo.idx ? adaptInfo.original : d)));
    setAdaptInfo(null);
  }

  async function adaptCurrentDay() {
    const day = plan[dayIdx];
    if (!day) return;
    if (all.length === 0) {
      Alert.alert(
        'Exercices non chargés',
        "La liste des exercices n'a pas pu être chargée. Vérifie ta connexion internet, puis relance l'app."
      );
      return;
    }
    const areas = adaptAreas;
    const opts = adaptOpts;
    const extra = adaptText.trim();
    setAdaptBusy(true);
    setAdaptError('');
    try {
      let pool = candidates(all, gear, level);
      if (pool.length < 10) pool = all.filter((e) => e.category === 'strength');
      // Exercices permis: on retire d'avance tout ce qui sollicite les zones à ménager
      const safe = pool.filter((e) => !violates(e, areas) && gearOk(e, opts));
      if (safe.length < 6) {
        throw new Error("Trop peu d'exercices possibles avec ces choix. Retire une zone ou change ton matériel.");
      }

      const strengthItems = day.items.filter((it) => !it.cardio);
      const toReplace = strengthItems.filter((it) => violates(it.ex, areas) || !gearOk(it.ex, opts));
      const toKeep = strengthItems.filter((it) => !toReplace.includes(it));
      const oldRest = new Map<string, number | undefined>(day.items.map((it) => [it.ex.id, it.rest]));
      const oldTempo = new Map<string, string | undefined>(day.items.map((it) => [it.ex.id, it.tempo]));

      // Catalogue ciblé: les muscles de la journée, les alternatives les plus douces en premier (★)
      const dayMuscles = new Set(strengthItems.map((it) => it.ex.primaryMuscles[0] ?? ''));
      let cat: Exercise[] = [];
      dayMuscles.forEach((m) => {
        cat.push(
          ...safe
            .filter((e) => (e.primaryMuscles[0] ?? '') === m)
            .sort((a, b) => safetyScore(b, areas) - safetyScore(a, areas))
            .slice(0, 40)
        );
      });
      if (cat.length < 12) {
        cat = safe.slice().sort((a, b) => safetyScore(b, areas) - safetyScore(a, areas)).slice(0, 80);
      }

      let newItems: Item[] = [];
      let usedAI = false;
      let aiNote = '';
      let coachSays = '';

      try {
        const catalogue = cat
          .map((e, i) => {
            const star = safetyScore(e, areas) >= 4 ? ' ★' : '';
            return `${i}|${e.name}|${e.primaryMuscles[0] ?? ''}|${e.equipment ?? 'none'}${star}`;
          })
          .join('\n');
        const describe = (it: Item) =>
          `${it.ex.name} (${it.sets}x${it.reps}, muscle: ${it.ex.primaryMuscles[0] ?? ''})`;
        const optLabels = ADAPT_OPTIONS.filter((o) => opts.includes(o.key)).map((o) => o.label);
        const tips = areas
          .map((a) => AREA_RULES.find((r) => r.label === a)?.tip)
          .filter(Boolean)
          .join('\n- ');

        const prompt = `Tu es un coach de musculation expert en prévention des blessures et en optimisation de l'entraînement. Adapte la séance du jour pour que l'utilisateur puisse s'entraîner EFFICACEMENT malgré sa limitation, sans simplement retirer des exercices.
Séance actuelle : "${day.name}".
${toReplace.length > 0 ? `Exercices à REMPLACER (ils sollicitent une zone à ménager) : ${toReplace.map(describe).join(' ; ')}.\n` : ''}${toKeep.length > 0 ? `Exercices à CONSERVER (déjà compatibles) : ${toKeep.map(describe).join(' ; ')}.\n` : ''}${areas.length > 0 ? `Zones à ménager et principes :\n- ${tips}\n` : ''}${optLabels.length > 0 ? `Ajustements demandés : ${optLabels.join(' ; ')}.\n` : ''}${extra ? `Précision de l'utilisateur : "${extra}".\n` : ''}Règles d'optimisation :
- Remplace chaque exercice à remplacer par une alternative du catalogue qui cible le MÊME muscle principal et un mouvement équivalent (ex. : développé couché → développé à prise neutre sur machine), en choisissant en priorité les exercices marqués ★ (plus doux pour la zone).
- Garde le volume de la séance (nombre d'exercices et de séries) et un ordre logique : mouvement polyarticulaire d'abord, isolation ensuite.
- Ne retire un exercice que s'il n'existe aucune alternative sûre.
- Si "30 minutes" : 3 à 4 exercices, 2 à 3 séries chacun. Si "plus légère" : moins de séries et des mouvements moins exigeants.
- Ajuste les séries et les répétitions si utile (ex. : répétitions plus hautes et charge plus légère pour une zone sensible).
- Choisis UNIQUEMENT des exercices du catalogue (n|nom|muscle|équipement).
Réponds UNIQUEMENT en JSON valide : {"exercises":[{"n":12,"sets":3,"reps":"10-12"}],"note":"une phrase qui explique la logique de l'adaptation"}

Catalogue :
${catalogue}`;

        const json = await callGemini(prompt);
        const seen = new Set<number>();
        for (const x of json.exercises ?? []) {
          const n = Number(x.n);
          const ex = cat[n];
          if (!ex || seen.has(n)) continue;
          seen.add(n);
          newItems.push({
            ex: slim(ex),
            sets: Number(x.sets) || 3,
            reps: String(x.reps ?? '8-12'),
            rest: oldRest.get(ex.id),
            tempo: oldTempo.get(ex.id),
          });
        }
        if (opts.includes('time')) newItems = newItems.slice(0, 4);
        usedAI = newItems.length >= 2;
        coachSays = typeof json.note === 'string' ? json.note.trim() : '';
        if (!usedAI) aiNote = 'Réponse incomplète.';
      } catch (e: any) {
        aiNote = e?.message ?? "L'IA n'a pas répondu.";
      }

      if (!usedAI) {
        if (areas.length === 0 && opts.length === 0) {
          throw new Error(aiNote || "L'IA n'a pas répondu.");
        }
        newItems = adaptByRules(day, areas, opts, safe);
      }
      if (newItems.length < 2) {
        throw new Error("Pas assez d'exercices possibles avec ces choix. Retire une zone ou change ton matériel.");
      }

      const cardioItems = adaptCardio(day.items.filter((it) => it.cardio), areas, opts, all);
      const baseName = day.name.replace(/\s*\(Adaptée\)\s*$/, '');

      const parts: string[] = [];
      if (areas.length > 0) parts.push(`Zones ménagées : ${areas.join(', ')}.`);
      const optTxt = ADAPT_OPTIONS.filter((o) => opts.includes(o.key)).map((o) => o.label);
      if (optTxt.length > 0) parts.push(`${optTxt.join(', ')}.`);
      const swaps = swapLines(day.items, newItems);
      if (swaps.length > 0) parts.push(`Remplacements : ${swaps.join(' · ')}.`);
      if (coachSays) parts.push(coachSays);
      if (!usedAI) {
        parts.push(
          `Adaptée avec les règles de l'app (IA indisponible : ${aiNote || 'pas de réponse'}).` +
            (extra ? " Ta précision écrite n'a pas été utilisée." : '')
        );
      }

      setAdaptInfo({
        idx: dayIdx,
        original: adaptInfo && adaptInfo.idx === dayIdx ? adaptInfo.original : day,
        text: parts.join(' '),
      });
      setPlan(
        plan.map((d, i) =>
          i === dayIdx ? { name: `${baseName} (Adaptée)`, items: [...newItems, ...cardioItems] } : d
        )
      );
      setAdaptText('');
      setAdaptAreas([]);
      setAdaptOpts([]);
      setAdaptFull(true);
      setScreen('day');
    } catch (e: any) {
      setAdaptError(e?.message ?? 'Adaptation impossible. Réessaie.');
    }
    setAdaptBusy(false);
  }

  function confirmGenerate() {
    if (plan.length === 0) {
      generate();
      return;
    }
    Alert.alert(
      'Remplacer ton programme ?',
      'Ton programme actuel et tes modifications seront remplacés.',
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Remplacer', style: 'destructive', onPress: generate },
      ]
    );
  }

  function pick(item: Item) {
    setCurrent(item);
    setLinkDraft(null);
    setHistOpen(false);
    setRestLeft(null);
    const today = todayStr();
    const logs = history[item.ex.id] ?? [];
    const todayLog = logFor(logs, today, dayIdx);

    if (todayLog && todayLog.sets.length > 0 && !item.cardio) {
      const restored: SetEntry[] = todayLog.sets.map((s, idx) => ({
        id: `${Date.now()}-${idx}`,
        weight: s.weight,
        reps: s.reps,
        effort: s.effort ?? 'bien',
        at: s.at,
      }));
      setSets(restored);
      const lastSet = restored[restored.length - 1];
      setWeight(String(lastSet.weight));
      setReps(String(lastSet.reps));
    } else {
      setSets([]);
      const lastLog = logs[logs.length - 1];
      if (!item.cardio && lastLog && lastLog.sets.length > 0) {
        const lastSet = lastLog.sets[lastLog.sets.length - 1];
        setWeight(String(lastSet.weight));
        setReps(String(lastSet.reps));
      } else {
        const s = item.cardio ? null : suggest(logs, item.reps);
        setWeight(logs.length === 0 && item.startWeight ? String(item.startWeight) : s ? String(s.weight) : '');
        setReps(s ? String(s.targetReps) : '');
      }
    }
    setScreen('exercise');
  }

  function todayLogOf(id: string, dIdx: number = dayIdx) {
    return logFor(history[id], todayStr(), dIdx);
  }

  function isDoneToday(id: string, dIdx: number = dayIdx) {
    const l = todayLogOf(id, dIdx);
    return !!l && isLogDone(l);
  }

  // Sauvegarde les séries du jour tout de suite: elles restent même si tu sors de l'exercice.
  // Elles sont rattachées à la journée du programme où tu les fais (dayIdx).
  // L'exercice est "terminé" (coche verte) quand toutes les séries prévues sont faites,
  // ou quand tu appuies sur "Enregistrer et terminer".
  function syncTodayHistory(
    exId: string,
    updatedSets: SetEntry[],
    targetSets: number,
    forceDone = false
  ) {
    const today = todayStr();
    setHistory((prev) => {
      const prevLogs = prev[exId] ?? [];
      const sameDay = (l: SessionLog) =>
        l.date === today && (l.day === undefined || l.day === dayIdx);
      const prevToday = prevLogs.find(sameDay);
      const filtered = prevLogs.filter((l) => !sameDay(l));
      if (updatedSets.length === 0) {
        return { ...prev, [exId]: filtered };
      }
      const done =
        forceDone ||
        updatedSets.length >= targetSets ||
        (prevToday?.done === true && updatedSets.length >= prevToday.sets.length);
      return {
        ...prev,
        [exId]: [
          ...filtered,
          {
            date: today,
            day: dayIdx,
            done,
            sets: updatedSets.map((s) => ({ weight: s.weight, reps: s.reps, effort: s.effort, at: s.at })),
          },
        ],
      };
    });
  }

  function commitSet(w: number, r: number) {
    if (!current) return;
    const nextSets: SetEntry[] = [
      ...sets,
      { id: String(Date.now()), weight: w, reps: r, effort: 'bien', at: Date.now() },
    ];
    setSets(nextSets);
    syncTodayHistory(current.ex.id, nextSets, current.sets);
    setRestLeft(current.rest ?? 90);
  }

  function addSet() {
    const w = parseFloat(weight.replace(',', '.'));
    const r = parseInt(reps, 10);
    if (isNaN(w) || isNaN(r)) return;

    const targetSets = current?.sets ?? 3;
    if (false && sets.length >= targetSets) { // confirmation retirée: le bouton « + Série supplémentaire » la remplace
      Alert.alert(
        'Série supplémentaire ?',
        `Tu as déjà complété les ${targetSets} séries recommandées pour cet exercice. Veux-tu vraiment ajouter une ${sets.length + 1}e série ?`,
        [
          { text: 'Annuler', style: 'cancel' },
          { text: 'Oui, ajouter', onPress: () => commitSet(w, r) },
        ]
      );
      return;
    }

    commitSet(w, r);
  }

  function setEffort(setId: string, effort: Effort) {
    const nextSets = sets.map((s) => (s.id === setId ? { ...s, effort } : s));
    setSets(nextSets);
    if (current) syncTodayHistory(current.ex.id, nextSets, current.sets);
  }

  function confirmRemoveSet(setId: string) {
    Alert.alert('Supprimer cette série ?', 'Elle sera retirée de ta séance.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: () => {
          if (!current) return;
          const nextSets = sets.filter((s) => s.id !== setId);
          setSets(nextSets);
          syncTodayHistory(current.ex.id, nextSets, current.sets);
        },
      },
    ]);
  }

  function setNote(exId: string, text: string) {
    setNotes((prev) => ({ ...prev, [exId]: text }));
  }

  function finish() {
    setRestLeft(null);
    if (current && sets.length > 0) {
      syncTodayHistory(current.ex.id, sets, current.sets, true);
    }
    setScreen('day');
  }

  // Passe à l'exercice suivant de la journée (enregistre celui-ci comme terminé)
  function nextExercise() {
    setRestLeft(null);
    if (current && sets.length > 0) {
      syncTodayHistory(current.ex.id, sets, current.sets, true);
    }
    const items = plan[dayIdx]?.items ?? [];
    const i = items.findIndex((it) => it.ex.id === current?.ex.id);
    if (i >= 0 && i + 1 < items.length) {
      pick(items[i + 1]);
    } else {
      setAutoMode(false);
      setScreen('day');
    }
  }

  // Lecture automatique: on enchaîne les exercices de la journée, l'un après l'autre
  function startAuto() {
    const items = plan[dayIdx]?.items ?? [];
    if (items.length === 0) return;
    const first = items.find((it) => !isDoneToday(it.ex.id)) ?? items[0];
    setAutoMode(true);
    pick(first);
  }

  // ---------- Vidéo, photos et liens des exercices ----------
  function ytIdFromUrl(u: string): string | null {
    const m = u.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/))([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  }

  // Cherche la vidéo la plus pertinente (une seule fois par exercice): d'abord les chaînes préférées,
  // puis une recherche générale
  async function ytCall(path: string): Promise<{ ok: boolean; status: number; data: any }> {
    try {
      const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}&key=${YT_KEY}`);
      const data: any = await res.json().catch(() => null);
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: null };
    }
  }

  function ytErrorMsg(status: number, data: any): string {
    const reason: string = data?.error?.errors?.[0]?.reason ?? '';
    if (reason === 'quotaExceeded' || /quota/i.test(data?.error?.message ?? '')) {
      return 'Limite quotidienne de recherches YouTube atteinte. Réessaie demain.';
    }
    if (status === 403) {
      return "L'API YouTube n'est pas activée pour cette clé. Active « YouTube Data API v3 » dans Google Cloud.";
    }
    if (status === 400) return 'Clé YouTube invalide. Vérifie YT_KEY tout en haut de index.tsx.';
    return `YouTube a refusé la demande (${status}).`;
  }

  // Identifiant d'une chaîne à partir de son @nom (gardé en mémoire pour ne pas le redemander)
  async function channelIdFor(handle: string): Promise<string | null> {
    if (!channelsLoaded.current) {
      channelsLoaded.current = true;
      try {
        const raw = await AsyncStorage.getItem(CHANNELS_KEY);
        if (raw) channelCache.current = JSON.parse(raw);
      } catch {}
    }
    const cache = channelCache.current;
    if (cache[handle] !== undefined) return cache[handle] || null;
    const r = await ytCall(`channels?part=id&forHandle=${encodeURIComponent(handle)}`);
    if (!r.ok) return null;
    const id: string = r.data?.items?.[0]?.id ?? '';
    cache[handle] = id; // '' = chaîne introuvable: on ne réessaie pas
    AsyncStorage.setItem(CHANNELS_KEY, JSON.stringify(cache)).catch(() => {});
    return id || null;
  }

  async function fetchVideoId(ex: Exercise): Promise<{ id: string | null; msg?: string }> {
    if (!YT_KEY || YT_KEY.startsWith('COLLE')) return { id: null };
    // 1) Chaînes préférées (DeltaBolic, Bodybuilding.com): on garde un résultat dont le titre correspond
    for (const ch of PREFERRED_CHANNELS.filter((c) => !c.fr)) {
      const cid = await channelIdFor(ch.handle);
      if (!cid) continue;
      const r = await ytCall(
        `search?part=snippet&type=video&maxResults=6&videoEmbeddable=true&safeSearch=strict` +
          `&channelId=${cid}&q=${encodeURIComponent(ex.name.replace(/\([^)]*\)/g, ' ').trim())}`
      );
      if (!r.ok) {
        if (r.status === 403 || r.status === 400) return { id: null, msg: ytErrorMsg(r.status, r.data) };
        continue;
      }
      const hit = (r.data?.items ?? []).find((it: any) =>
        titleMatches(it?.snippet?.title ?? '', ex.name)
      );
      if (hit?.id?.videoId) return { id: hit.id.videoId };
    }
    // 2) Recherche générale
    const q = `${ex.name.replace(/\([^)]*\)/g, ' ')} ${VIDEO_SUFFIX}`;
    const r = await ytCall(
      `search?part=snippet&type=video&maxResults=8&videoEmbeddable=true&safeSearch=strict&q=${encodeURIComponent(q)}`
    );
    if (r.ok) {
      // On ne garde QUE une vidéo dont le titre correspond à l'exercice; sinon la recherche YouTube s'ouvre
      const hit = (r.data?.items ?? []).find((it: any) => titleMatches(it?.snippet?.title ?? '', ex.name));
      return { id: hit?.id?.videoId ?? null };
    }
    return { id: null, msg: ytErrorMsg(r.status, r.data) };
  }

  async function openVideo(ex: Exercise) {
    // Sans clé (ou sans résultat): page de résultats YouTube pour CET exercice
    // (et non la page de la chaîne, qui ne montre pas l'exercice).
    const channelSearch =
      'https://www.youtube.com/results?search_query=' +
      encodeURIComponent(`"${ex.name.replace(/\([^)]*\)/g, ' ').trim()}" exercise form`);
    const open = (url: string) =>
      Linking.openURL(url).catch(() =>
        Alert.alert('Erreur', "Impossible d'ouvrir ce lien sur ce téléphone.")
      );

    if (vlinks[ex.id]) {
      setCurVid((p) => ({ ...p, [ex.id]: '' }));
      open(vlinks[ex.id]);
      return;
    }
    if (videos[ex.id]) {
      setCurVid((p) => ({ ...p, [ex.id]: videos[ex.id] }));
      open(`https://www.youtube.com/watch?v=${videos[ex.id]}`);
      return;
    }
    if (!YT_KEY || YT_KEY.startsWith('COLLE')) {
      open(channelSearch);
      return;
    }
    setYtBusy(true);
    const r = await fetchVideoId(ex);
    setYtBusy(false);
    if (r.id) {
      const id = r.id;
      setCurVid((p) => ({ ...p, [ex.id]: id }));
      setVideos((prev) => ({ ...prev, [ex.id]: id }));
      saveYtThumb(ex.id, id);
      open(`https://www.youtube.com/watch?v=${id}`);
    } else if (r.msg) {
      Alert.alert('Vidéo', r.msg, [
        { text: 'Chercher sur YouTube', onPress: () => open(channelSearch) },
        { text: 'Fermer', style: 'cancel' },
      ]);
    } else {
      open(channelSearch);
    }
  }

  // ── Vidéo suivante: on fait défiler les vidéos des chaînes préférées pour trouver la bonne ──
  async function loadCandidates(ex: Exercise) {
    const out: { id: string; title: string; ch: string }[] = [];
    const seen = new Set<string>();
    const q = ex.name.replace(/\([^)]*\)/g, ' ').trim();
    for (const ch of PREFERRED_CHANNELS) {
      const cid = await channelIdFor(ch.handle);
      if (!cid) continue;
      const r = await ytCall(
        `search?part=snippet&type=video&maxResults=4&videoEmbeddable=true&safeSearch=strict` +
          `&channelId=${cid}&q=${encodeURIComponent(q)}`
      );
      if (!r.ok) {
        if (r.status === 403 || r.status === 400) {
          Alert.alert('Vidéo', ytErrorMsg(r.status, r.data));
          break;
        }
        continue;
      }
      for (const it of r.data?.items ?? []) {
        const id: string | undefined = it?.id?.videoId;
        if (!id || seen.has(id)) continue;
        const title = String(it?.snippet?.title ?? '')
          .replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
        // Chaînes en anglais: le titre doit correspondre à l'exercice (même matériel). Chaînes françaises: on garde tout.
        if (!ch.fr && !titleMatches(title, ex.name)) continue;
        seen.add(id);
        out.push({ id, title, ch: ch.name });
      }
    }
    if (out.length < 4) {
      const gq = `${q} ${VIDEO_SUFFIX}`;
      const g = await ytCall(
        `search?part=snippet&type=video&maxResults=12&videoEmbeddable=true&safeSearch=strict&q=${encodeURIComponent(gq)}`
      );
      if (g.ok) {
        for (const it of g.data?.items ?? []) {
          const id: string | undefined = it?.id?.videoId;
          if (!id || seen.has(id)) continue;
          const title = String(it?.snippet?.title ?? '')
            .replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
          if (!titleMatches(title, ex.name)) continue;
          seen.add(id);
          out.push({ id, title, ch: String(it?.snippet?.channelTitle ?? 'YouTube') });
        }
      }
    }
    return out;
  }

  async function nextVideo(ex: Exercise) {
    const openUrl = (url: string) =>
      Linking.openURL(url).catch(() => Alert.alert('Erreur', "Impossible d'ouvrir ce lien sur ce téléphone."));
    const searchUrl =
      'https://www.youtube.com/results?search_query=' +
      encodeURIComponent(`"${ex.name.replace(/\([^)]*\)/g, ' ').trim()}" exercise form`);
    if (!YT_KEY || YT_KEY.startsWith('COLLE')) {
      openUrl(searchUrl);
      return;
    }
    let list = cands[ex.id];
    let pos = candPos[ex.id] ?? -1;
    if (!list) {
      setYtBusy(true);
      list = await loadCandidates(ex);
      setYtBusy(false);
      setCands((p) => ({ ...p, [ex.id]: list as { id: string; title: string; ch: string }[] }));
      const cur = videos[ex.id];
      pos = cur ? list.findIndex((v) => v.id === cur) : -1;
    }
    if (list.length === 0) {
      Alert.alert('Vidéo', "Aucune autre vidéo sûre trouvée pour cet exercice. Essaie « Choisir la bonne vidéo » dans ⋯ Plus.");
      return;
    }
    pos = (pos + 1) % list.length;
    setCandPos((p) => ({ ...p, [ex.id]: pos }));
    setCurVid((p) => ({ ...p, [ex.id]: list![pos].id }));
    openUrl(`https://www.youtube.com/watch?v=${list[pos].id}`);
  }

  // Liste de vidéos des chaînes préférées pour CET exercice: on choisit la bonne, elle est gardée pour toujours
  async function loadVideoChoices(ex: Exercise) {
    if (!YT_KEY || YT_KEY.startsWith('COLLE')) {
      Alert.alert('Vidéo', "La clé YouTube n'est pas configurée.");
      return;
    }
    setPickBusy(true);
    const out: { id: string; title: string; thumb: string; ch: string }[] = [];
    for (const ch of PREFERRED_CHANNELS) {
      const cid = await channelIdFor(ch.handle);
      if (!cid) continue;
      const r = await ytCall(
        `search?part=snippet&type=video&maxResults=4&videoEmbeddable=true&safeSearch=strict` +
          `&channelId=${cid}&q=${encodeURIComponent(ex.name.replace(/\([^)]*\)/g, ' '))}`
      );
      if (!r.ok) {
        if (r.status === 403 || r.status === 400) {
          Alert.alert('Vidéo', ytErrorMsg(r.status, r.data));
          break;
        }
        continue;
      }
      for (const it of r.data?.items ?? []) {
        const id: string | undefined = it?.id?.videoId;
        if (!id) continue;
        out.push({
          id,
          title: String(it?.snippet?.title ?? '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"'),
          thumb: it?.snippet?.thumbnails?.medium?.url ?? '',
          ch: ch.name,
        });
      }
    }
    setPickList(out);
    setPickBusy(false);
  }

  function chooseVideo(ex: Exercise, id: string) {
    clearAutoVideo(ex.id);
    setVlinks((p) => {
      const n = { ...p };
      delete n[ex.id];
      return n;
    });
    setVideos((p) => ({ ...p, [ex.id]: id }));
    thumbTried.current.delete(ex.id);
    saveYtThumb(ex.id, id);
    setPickList(null);
    Alert.alert('Vidéo enregistrée', 'Cette vidéo sera ouverte à chaque fois pour cet exercice.');
  }

  function saveVideoLink(exId: string, raw: string) {
    const url = raw.trim();
    if (!url) {
      setVlinks((p) => {
        const n = { ...p };
        delete n[exId];
        return n;
      });
      // Mon lien est retiré: l'image YouTube automatique pourra être retrouvée
      autoTried.current.delete(exId);
      thumbTried.current.delete(exId);
    } else {
      const full = /^https?:\/\//i.test(url) ? url : 'https://' + url;
      setVlinks((p) => ({ ...p, [exId]: full }));
      clearAutoVideo(exId); // mon lien remplace l'image YouTube automatique
    }
    setLinkDraft(null);
  }

  async function pickPhoto(ex: Exercise) {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.4,
        base64: true,
      });
      if (res.canceled || !res.assets?.[0]?.base64) return;
      const a = res.assets[0];
      const data = `data:${a.mimeType ?? 'image/jpeg'};base64,${a.base64}`;
      if (data.length > 1800000) {
        Alert.alert('Image trop lourde', 'Choisis une photo plus petite ou recadre-la davantage.');
        return;
      }
      await AsyncStorage.setItem(PHOTO_PREFIX + ex.id, data);
      setPhotos((p) => ({ ...p, [ex.id]: data }));
      clearAutoVideo(ex.id); // ma photo remplace l'image YouTube automatique
    } catch {
      Alert.alert('Photo', "Impossible d'ajouter cette photo.");
    }
  }

  function removePhoto(ex: Exercise) {
    AsyncStorage.removeItem(PHOTO_PREFIX + ex.id).catch(() => {});
    setPhotos((p) => ({ ...p, [ex.id]: '' }));
    autoTried.current.delete(ex.id);
    thumbTried.current.delete(ex.id);
  }

  function loadMedia(id: string) {
    if (mediaLoaded.current.has(id)) return;
    mediaLoaded.current.add(id);
    AsyncStorage.multiGet([PHOTO_PREFIX + id, YTTHUMB_PREFIX + id])
      .then((rows) => {
        const photo = rows[0]?.[1] ?? '';
        const thumb = rows[1]?.[1] ?? '';
        setPhotos((p) => (p[id] !== undefined ? p : { ...p, [id]: photo }));
        setYtThumbs((p) => (p[id] !== undefined ? p : { ...p, [id]: thumb }));
      })
      .catch(() => {
        mediaLoaded.current.delete(id);
      });
  }

  // Enregistre l'image du mouvement (miniature de la vidéo) dans la mémoire du téléphone
  async function saveYtThumb(exId: string, videoId: string) {
    if (thumbTried.current.has(exId)) return;
    thumbTried.current.add(exId);
    try {
      const res = await fetch(`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`);
      if (!res.ok) return;
      const blob = await res.blob();
      const data: string = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onloadend = () => resolve(String(fr.result));
        fr.onerror = () => reject(new Error('lecture'));
        fr.readAsDataURL(blob);
      });
      if (!data.startsWith('data:image')) return;
      await AsyncStorage.setItem(YTTHUMB_PREFIX + exId, data);
      setYtThumbs((p) => ({ ...p, [exId]: data }));
    } catch {
      thumbTried.current.delete(exId); // on pourra réessayer plus tard
    }
  }

  // Quand l'utilisateur ajoute sa photo ou son lien: l'image YouTube automatique est effacée
  function clearAutoVideo(exId: string) {
    AsyncStorage.removeItem(YTTHUMB_PREFIX + exId).catch(() => {});
    setYtThumbs((p) => ({ ...p, [exId]: '' }));
    setVideos((p) => {
      if (!p[exId]) return p;
      const n = { ...p };
      delete n[exId];
      return n;
    });
  }

  // Image à afficher: ma photo > image de la base > miniature de mon lien > image YouTube enregistrée
  function mediaPhotoFor(ex: Exercise): { uri?: string; isThumb: boolean } {
    const own = photos[ex.id];
    if (own) return { uri: own, isThumb: false };
    if (ex.images.length === 0) {
      const linkVid = ytIdFromUrl(vlinks[ex.id] ?? '');
      if (linkVid) return { uri: `https://i.ytimg.com/vi/${linkVid}/hqdefault.jpg`, isThumb: true };
      const saved = ytThumbs[ex.id];
      if (saved) return { uri: saved, isThumb: true };
      const vid = videos[ex.id];
      if (vid) return { uri: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, isThumb: true };
    }
    return { isThumb: false };
  }

  // Petite image dans la liste des exercices d'une journée
  function listThumbFor(ex: Exercise): string | null {
    if (photos[ex.id]) return photos[ex.id];
    if (ex.images[0]) return /^https?:/.test(ex.images[0]) ? ex.images[0] : BASE + 'exercises/' + ex.images[0];
    return mediaPhotoFor(ex).uri ?? null;
  }

  function renderVisual(ex: Exercise) {
    const m = mediaPhotoFor(ex);
    return (
      <ExerciseVisual
        images={ex.images}
        name={ex.name}
        photoUri={m.uri}
        isThumb={m.isThumb}
        onPlay={() => openVideo(ex)}
      />
    );
  }

  function renderMedia(ex: Exercise) {
    const hasPhoto = !!photos[ex.id];
    const hasLink = !!vlinks[ex.id];
    return (
      <View>
        <View style={styles.mediaRow}>
          <Pressable style={styles.mediaBtn} onPress={() => pickPhoto(ex)}>
            <Text style={styles.mediaBtnText}>
              {hasPhoto ? '📷 Changer la photo' : '📷 Ajouter une photo'}
            </Text>
          </Pressable>
          <Pressable style={styles.mediaBtn} onPress={() => setLinkDraft(vlinks[ex.id] ?? '')}>
            <Text style={styles.mediaBtnText}>
              {hasLink ? '🎬 Modifier le lien' : '🎬 Ajouter un lien vidéo'}
            </Text>
          </Pressable>
        </View>
        {hasPhoto && (
          <Pressable onPress={() => removePhoto(ex)} hitSlop={8}>
            <Text style={styles.mediaRemove}>Retirer ma photo</Text>
          </Pressable>
        )}
        {linkDraft !== null && (
          <View style={styles.linkBox}>
            <TextInput
              style={styles.linkInput}
              value={linkDraft}
              onChangeText={setLinkDraft}
              placeholder="Colle un lien YouTube ou autre"
              placeholderTextColor={C.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <View style={styles.linkBtns}>
              <Pressable style={styles.linkBtn} onPress={() => saveVideoLink(ex.id, linkDraft)}>
                <Text style={styles.linkBtnText}>Enregistrer</Text>
              </Pressable>
              <Pressable style={styles.linkBtn} onPress={() => setLinkDraft(null)}>
                <Text style={styles.linkBtnText}>Annuler</Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>
    );
  }

  // ---------- Boutons + et - de la charge et des reps ----------
  function bumpWeight(delta: number) {
    const cur = parseFloat(weight.replace(',', '.'));
    const base = isNaN(cur) ? 0 : cur;
    setWeight(String(Math.max(0, Math.round((base + delta) * 100) / 100)));
  }

  function bumpReps(delta: number) {
    const cur = parseInt(reps, 10);
    if (isNaN(cur)) {
      // Champ vide: la cible s'affiche en gris (ex. 6 - 10).
      // − écrit juste sous la cible (5), + écrit le minimum + 1 (7).
      // Ensuite, chaque clic ajoute ou enlève 1 (7 → 8, 9… ou 5 → 6, 7…).
      const target = current?.reps ?? '';
      const range = target.match(/(\d+)\s*-\s*(\d+)/);
      if (range) {
        const low = parseInt(range[1], 10);
        setReps(String(Math.max(0, low + delta)));
        return;
      }
      const single = target.match(/^\s*(\d+)/);
      if (single) {
        setReps(String(Math.max(0, parseInt(single[1], 10) + delta)));
        return;
      }
    }
    const base = isNaN(cur) ? 0 : cur;
    setReps(String(Math.max(0, base + delta)));
  }

  // ---------- Fin de séance, calendrier ----------
  function bodyLbValue() {
    const v = parseFloat(nWeight.replace(',', '.'));
    return v >= 80 && v <= 500 ? v : 170;
  }

  function computeWorkout(dIdx: number, rpeVal: number, noteVal: string): Workout | null {
    const day = plan[dIdx];
    if (!day) return null;
    const today = todayStr();
    const entries: WorkoutEntry[] = [];
    let totalReps = 0;
    let totalSets = 0;
    let volume = 0;
    let cardioMin = 0;
    let firstAt = Infinity;
    for (const it of day.items) {
      const log = logFor(history[it.ex.id], today, dIdx);
      if (!log || log.sets.length === 0) continue;
      if (it.cardio) {
        const m = log.sets[0]?.reps ?? (parseInt(it.reps, 10) || 0);
        cardioMin += m;
        entries.push({ name: it.ex.name, muscle: 'cardio', cardio: true, minutes: m, sets: [] });
        continue;
      }
      entries.push({
        name: it.ex.name,
        muscle: it.ex.primaryMuscles[0] ?? '',
        sets: log.sets.map((s) => ({ weight: s.weight, reps: s.reps })),
        note: (notes[it.ex.id] ?? '').trim() || undefined,
      });
      for (const s of log.sets) {
        totalSets += 1;
        totalReps += s.reps;
        volume += s.weight * s.reps;
        if (typeof s.at === 'number' && s.at < firstAt) firstAt = s.at;
      }
    }
    const endedAt = Date.now();
    let durationMin = isFinite(firstAt)
      ? Math.round((endedAt - (firstAt - 2 * 60000)) / 60000)
      : Math.round(totalSets * 2.5 + cardioMin);
    durationMin = Math.min(240, Math.max(1, durationMin));
    return {
      id: `${today}-${dIdx}-${endedAt}`,
      date: today,
      dayIdx: dIdx,
      dayName: day.name,
      startedAt: endedAt - durationMin * 60000,
      endedAt,
      durationMin,
      totalReps,
      totalSets,
      volumeLb: Math.round(volume),
      rpe: rpeVal,
      load: Math.round(rpeVal * durationMin),
      kcal: estimateKcal(durationMin, rpeVal, bodyLbValue()),
      entries,
      note: noteVal || undefined,
    };
  }

  // Séance terminée: on demande l'effort perçu (ou on le reprend s'il est déjà enregistré)
  // ---------- Portail LeGym (serveur Supabase) ----------
  async function portalLoadStore(): Promise<PortalStore> {
    try {
      const raw = await AsyncStorage.getItem(PORTAL_KEY);
      if (raw) { const o = JSON.parse(raw); return { email: '', refresh: '', lastKey: '', programId: '', profileId: '', pending: [], ...o }; }
    } catch {}
    return { email: '', refresh: '', lastKey: '', programId: '', profileId: '', pending: [] };
  }
  async function portalSaveStore(patch: Partial<PortalStore>) {
    const cur = await portalLoadStore();
    await AsyncStorage.setItem(PORTAL_KEY, JSON.stringify({ ...cur, ...patch })).catch(() => {});
  }
  async function portalRestore(): Promise<boolean> {
    if (portalSess) return true;
    const st = await portalLoadStore();
    if (!st.refresh) return false;
    try {
      const j = await portalAuth('refresh_token', { refresh_token: st.refresh });
      portalSess = { email: st.email, refresh: j.refresh_token, access: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
      await portalSaveStore({ refresh: j.refresh_token });
      return true;
    } catch { return false; }
  }
  async function portalLogin() {
    if (!pEmail.trim() || !pPass) { setPMsg('Écris ton courriel et ton mot de passe.'); return; }
    setPBusy(true); setPMsg('');
    try {
      const j = await portalAuth('password', { email: pEmail.trim(), password: pPass });
      portalSess = { email: pEmail.trim(), refresh: j.refresh_token, access: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
      await portalSaveStore({ email: pEmail.trim(), refresh: j.refresh_token });
      setPPass(''); setPLogged(true); setPMsg('Connecté ✓');
      if (welcome) {
        try {
          const r = await portalFetchProgram();
          let nutriOk = false;
          try {
            const pid0 = r?.profileId ?? ((await portalGet('profiles?select=id&order=is_me.desc&limit=1'))[0]?.id ?? '');
            const pls = await portalGet('nutrition_plans?is_active=eq.true&select=*&order=updated_at.desc&limit=1' + (pid0 ? '&profile_id=eq.' + pid0 : ''));
            if (pls[0] && (pls[0].data?.days ?? []).length > 0) { nutriApply(pls[0], 0); nutriOk = true; }
          } catch {}
          if (r && (r.prog?.data?.days ?? []).length > 0) {
            setWelcome(false); portalApply(r.prog, r.profileId);
            if (nutriOk) setPMsg('Connecté ✓ Programme + plan de nutrition importés.');
          } else if (nutriOk) { setWelcome(false); setScreen('program'); setPMsg('Connecté ✓ Plan de nutrition importé. Aucun programme actif pour l’instant.'); }
          else setPMsg('Connecté ✓ Aucun programme ne t’attend pour l’instant. Tu peux en créer un avec l’IA ci-dessous.');
        } catch (e2: any) { setPMsg('Connecté ✓ Mais impossible de lire ton programme: ' + (e2?.message ?? '')); }
      }
    } catch (e: any) { setPMsg(e?.message ?? 'Connexion impossible.'); }
    setPBusy(false);
  }
  async function welcomeSkip() {
    await AsyncStorage.setItem(WELCOME_SKIP_KEY, '1').catch(() => {});
    setWelcome(false); setScreen('profile');
  }
  async function portalLogout() {
    portalSess = null; setPLogged(false); setPMsg('Déconnecté.');
    await portalSaveStore({ refresh: '' });
  }
  async function portalFetchAllPrograms(): Promise<{ progs: any[]; profileId: string }> {
    const me = await portalGet('profiles?select=id&order=is_me.desc&limit=1');
    const profileId = me[0]?.id ?? '';
    const progs = await portalGet('programs?is_active=eq.true&select=*&order=updated_at.desc&limit=12' + (profileId ? '&profile_id=eq.' + profileId : ''));
    return { progs: (progs ?? []).filter((x: any) => (x?.data?.days ?? []).length > 0), profileId };
  }
  async function portalFetchProgram(): Promise<{ prog: any; profileId: string } | null> {
    const me = await portalGet('profiles?select=id&order=is_me.desc&limit=1');
    const profileId = me[0]?.id ?? '';
    const progs = await portalGet('programs?is_active=eq.true&select=*&order=updated_at.desc&limit=1' + (profileId ? '&profile_id=eq.' + profileId : ''));
    return progs[0] ? { prog: progs[0], profileId } : null;
  }
  function portalToPlan(prog: any): { days: Day[]; links: Record<string, string> } {
    try { const nm = String(prog?.name ?? ''); if (nm) { setProgName(nm); AsyncStorage.setItem(PROGNAME_KEY, nm); } } catch {}
    const links: Record<string, string> = {};
    const days: Day[] = (prog?.data?.days ?? []).map((d: any, i: number) => ({
      name: String(d.name || 'Jour ' + (i + 1)),
      items: (d.exercises ?? []).map((x: any) => {
        const lib = x.exId ? all.find((e) => e.id === x.exId) : undefined;
        const nameKey = String(x.name || '').toLowerCase().trim();
        const byName = lib ?? all.find((e) => e.name.toLowerCase() === nameKey);
        const pImg: string[] = x.img ? [String(x.img)] : [];
        const ex: Exercise = byName
          ? (byName.images.length === 0 && pImg.length ? { ...byName, images: pImg } : byName)
          : {
              id: x.exId ? String(x.exId) : 'p_' + nameKey.replace(/[^a-z0-9]+/g, '_'),
              name: String(x.name || 'Exercice'),
              primaryMuscles: x.muscle ? String(x.muscle).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
              equipment: x.equipment || null, category: 'strength', level: 'beginner', images: pImg,
            };
        if (x.video && ytIdFromUrl(String(x.video))) links[ex.id] = String(x.video);
        return {
          ex, sets: parseInt(String(x.sets), 10) || 3, reps: String(x.reps || '10-12'),
          rest: parseInt(String(x.rest), 10) || 90, tempo: x.tempo ? String(x.tempo) : undefined,
          startWeight: parseFloat(String(x.weight ?? '').replace(',', '.')) > 0 ? parseFloat(String(x.weight).replace(',', '.')) : undefined,
        } as Item;
      }),
    }));
    return { days, links };
  }
  function portalApply(prog: any, profileId: string) {
    const { days, links } = portalToPlan(prog);
    if (days.length === 0) { Alert.alert('Portail', 'Ce programme n’a aucune journée.'); return; }
    setPlan(days);
    setVlinks((p) => ({ ...p, ...links }));
    setNextIdx(0); setDayIdx(0); setScreen('program');
    portalSaveStore({ lastKey: prog.id + '|' + prog.updated_at, programId: prog.id, profileId });
    setCurProgId(prog.id); setCurLocalId(''); AsyncStorage.removeItem(CURLOCAL_KEY).catch(() => {});
    Alert.alert('Programme chargé ✓', `« ${prog.name} » · ${days.length} journée(s).`);
  }
  function applyLocalProg(lp: { id: string; name: string; plan: Day[] }) {
    setPlan(lp.plan); setProgName(lp.name); AsyncStorage.setItem(PROGNAME_KEY, lp.name).catch(() => {});
    setCurProgId(''); portalSaveStore({ lastKey: '', programId: '' });
    setCurLocalId(lp.id); AsyncStorage.setItem(CURLOCAL_KEY, lp.id).catch(() => {});
    setNextIdx(0); setDayIdx(0); setScreen('program');
    Alert.alert('Programme chargé ✓', `« ${lp.name} » · ${lp.plan.length} journée(s).`);
  }
  async function refreshProgs() {
    setProgsMsg('');
    if (!pLogged) { setProgsMsg('Connecte-toi au portail (Profil → Portail) pour voir tes programmes du portail.'); return; }
    try {
      const { progs } = await portalFetchAllPrograms();
      setPortalProgs(progs);
      AsyncStorage.setItem(PROGS_KEY, JSON.stringify(progs)).catch(() => {});
      setProgsMsg(progs.length ? '' : 'Aucun programme actif dans le portail pour ton profil.');
    } catch { setProgsMsg('Impossible de joindre le portail pour l’instant. Réessaie plus tard.'); }
  }
  async function portalPull() {
    setPBusy(true); setPMsg('');
    try {
      if (!(await portalRestore())) throw new Error('Connecte-toi d’abord.');
      const r = await portalFetchProgram();
      if (!r) { setPMsg('Aucun programme « envoyé à l’iPhone » dans le portail pour ton profil.'); setPBusy(false); return; }
      const n = (r.prog?.data?.days ?? []).length;
      Alert.alert('Charger ce programme ?', `« ${r.prog.name} » (${n} journée(s)) remplacera ton programme actuel. Ton historique reste.`, [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Charger', onPress: () => portalApply(r.prog, r.profileId) },
      ]);
    } catch (e: any) { setPMsg(e?.message ?? 'Impossible de joindre le portail.'); }
    setPBusy(false);
  }
  // Plan de nutrition du portail -> écran Nutrition
  function portalNutriToPlan(plan: any, dayIdx: number): MealPlan {
    const day = (plan?.data?.days ?? [])[dayIdx] ?? { meals: [] };
    const fmt = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');
    const meals: Meal[] = (day.meals ?? []).map((m: any) => ({
      name: String(m.name || 'Repas'),
      time: String(m.time || ''),
      items: (m.items ?? []).map((it: any) => {
        const q = Number(it.qty) || 0;
        const k = q / 100;
        const useU = it.mode === 'u' && Number(it.unit_g) > 0;
        return {
          food: String(it.name || 'Aliment'),
          qty: useU ? `${fmt(Number(it.n) || 0)} ${it.unit_label || ''} (${Math.round(q)} g)` : `${Math.round(q)} g`,
          kcal: k * (Number(it.cal) || 0), p: k * (Number(it.protein) || 0),
          c: k * (Number(it.carbs) || 0), f: k * (Number(it.fat) || 0),
        } as MealItem;
      }),
    }));
    const tg = plan?.targets ?? {};
    const tips = [`Plan du portail : ${plan?.name ?? ''}${(plan?.data?.days ?? []).length > 1 ? ' · ' + (day.name ?? '') : ''}`];
    if (tg.kcal) tips.push(`Objectif du plan : ${Math.round(tg.kcal)} kcal · P ${Math.round(tg.protein || 0)} g · G ${Math.round(tg.carbs || 0)} g · L ${Math.round(tg.fat || 0)} g`);
    return { meals, tips };
  }
  function nutriApply(plan: any, di: number) {
    setNPlan(portalNutriToPlan(plan, di));
    setCurNutriId(plan.id); setCurLocalNId(''); AsyncStorage.removeItem(CURLOCALN_KEY).catch(() => {});
    AsyncStorage.setItem(NUTRIID_KEY, plan.id + '|' + plan.updated_at).catch(() => {});
  }
  function delLocalProg(id: string) {
    setLocalProgs((prev) => { const nx = prev.filter((x) => x.id !== id); AsyncStorage.setItem(LOCALPROGS_KEY, JSON.stringify(nx)).catch(() => {}); return nx; });
    setOpenProg('');
  }
  function delLocalNutri(id: string) {
    setLocalNutris((prev) => { const nx = prev.filter((x) => x.id !== id); AsyncStorage.setItem(LOCALNUTRIS_KEY, JSON.stringify(nx)).catch(() => {}); return nx; });
    setOpenNutri('');
  }
  function applyLocalNutri(lp: { id: string; name: string; plan: MealPlan }) {
    setNPlan(lp.plan); setCurNutriId(''); AsyncStorage.removeItem(NUTRIID_KEY).catch(() => {});
    setCurLocalNId(lp.id); AsyncStorage.setItem(CURLOCALN_KEY, lp.id).catch(() => {});
    Alert.alert('Plan chargé ✓', `« ${lp.name} »`);
    setScreen('program');
  }
  async function refreshNutris() {
    setNutrisMsg('');
    if (!pLogged) { setNutrisMsg('Connecte-toi au portail (Profil → Portail) pour voir tes plans du portail.'); return; }
    try {
      const me = await portalGet('profiles?select=id&order=is_me.desc&limit=1');
      const pid = me[0]?.id ?? '';
      const npls = (await portalGet('nutrition_plans?is_active=eq.true&select=*&order=updated_at.desc&limit=12' + (pid ? '&profile_id=eq.' + pid : ''))).filter((x: any) => (x?.data?.days ?? []).length > 0);
      setPortalNutris(npls);
      AsyncStorage.setItem(NUTRIS_KEY, JSON.stringify(npls)).catch(() => {});
      setNutrisMsg(npls.length ? '' : 'Aucun plan de nutrition actif dans le portail pour ton profil.');
    } catch { setNutrisMsg('Impossible de joindre le portail pour l’instant. Réessaie plus tard.'); }
  }
  function nutriPick(plan: any) {
    const days: any[] = plan?.data?.days ?? [];
    if (days.length === 0) { Alert.alert('Nutrition', 'Ce plan n’a aucune journée.'); return; }
    const go = (di: number) => { nutriApply(plan, di); Alert.alert('Plan chargé ✓', `« ${plan.name} »${days.length > 1 ? ' · ' + (days[di].name ?? '') : ''}`); };
    if (days.length === 1) go(0);
    else Alert.alert('Quelle journée ?', `« ${plan.name} » a ${days.length} journées.`, [
      ...days.slice(0, 6).map((d: any, i: number) => ({ text: String(d.name || 'Journée ' + (i + 1)), onPress: () => go(i) })),
      { text: 'Annuler', style: 'cancel' as const },
    ]);
  }
  // Un seul bouton : récupère le programme ET le plan de nutrition actifs, sans changer d'écran
  async function portalPullAll() {
    setPBusy(true); setPMsg('');
    try {
      if (!(await portalRestore())) throw new Error('Connecte-toi d’abord.');
      setPLogged(true);
      const r = await portalFetchProgram();
      const me = await portalGet('profiles?select=id&order=is_me.desc&limit=1');
      const pid = me[0]?.id ?? '';
      const plans = await portalGet('nutrition_plans?is_active=eq.true&select=*&order=updated_at.desc&limit=1' + (pid ? '&profile_id=eq.' + pid : ''));
      const plan = plans[0];
      const nDays = (r?.prog?.data?.days ?? []).length;
      const hasProg = !!r && nDays > 0;
      const hasPlan = !!plan && (plan.data?.days ?? []).length > 0;
      if (!hasProg && !hasPlan) { setPMsg('Rien d’actif dans le portail pour ton profil (ni programme, ni plan de nutrition).'); setPBusy(false); return; }
      const lines: string[] = [];
      if (hasProg) lines.push(`Programme : « ${r!.prog.name} » (${nDays} journée(s))`);
      if (hasPlan) lines.push(`Nutrition : « ${plan.name} »`);
      Alert.alert('Récupérer ce qui est actif ?', lines.join('\n') + '\n\nCela remplace ton programme et ton plan actuels. Ton historique reste.', [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Récupérer', onPress: () => {
          const done: string[] = [];
          if (hasProg) {
            const { days, links } = portalToPlan(r!.prog);
            if (days.length > 0) {
              setPlan(days); setVlinks((p) => ({ ...p, ...links })); setNextIdx(0); setDayIdx(0);
              portalSaveStore({ lastKey: r!.prog.id + '|' + r!.prog.updated_at, programId: r!.prog.id, profileId: r!.profileId });
              setCurProgId(r!.prog.id);
              done.push('programme');
            }
          }
          if (hasPlan) { nutriApply(plan, 0); done.push('plan de nutrition'); }
          setPMsg('Récupéré ✓ : ' + done.join(' + ') + '.');
        } },
      ]);
    } catch (e: any) { setPMsg(e?.message ?? 'Impossible de joindre le portail.'); }
    setPBusy(false);
  }
  async function portalPullNutrition() {
    try {
      if (!(await portalRestore())) { Alert.alert('Portail', 'Connecte-toi d’abord (tuile « Portail »).'); return; }
      setPLogged(true);
      const me = await portalGet('profiles?select=id&order=is_me.desc&limit=1');
      const pid = me[0]?.id ?? '';
      const plans = await portalGet('nutrition_plans?is_active=eq.true&select=*&order=updated_at.desc&limit=1' + (pid ? '&profile_id=eq.' + pid : ''));
      const plan = plans[0];
      if (!plan) { Alert.alert('Portail', 'Aucun plan de nutrition marqué « actif » pour ton profil dans le portail.'); return; }
      const days: any[] = plan.data?.days ?? [];
      if (days.length === 0) { Alert.alert('Portail', 'Ce plan n’a aucune journée.'); return; }
      const apply = (di: number) => {
        nutriApply(plan, di);
        setScreen('nutrition');
        Alert.alert('Plan chargé ✓', `« ${plan.name} »${days.length > 1 ? ' · ' + (days[di].name ?? '') : ''}`);
      };
      if (days.length === 1) apply(0);
      else Alert.alert('Quelle journée ?', `« ${plan.name} » a ${days.length} journées.`, [
        ...days.slice(0, 6).map((d: any, i: number) => ({ text: String(d.name || 'Journée ' + (i + 1)), onPress: () => apply(i) })),
        { text: 'Annuler', style: 'cancel' as const },
      ]);
    } catch (e: any) { Alert.alert('Portail', e?.message ?? 'Impossible de joindre le portail.'); }
  }
  function portalRow(w: Workout, st: PortalStore) {
    return {
      client_id: w.id, program_id: st.programId || null, profile_id: st.profileId || null,
      day_name: w.dayName, done_at: new Date(w.endedAt).toISOString(), duration_min: w.durationMin,
      rpe: w.rpe, kcal: w.kcal, sets: w.entries, note: w.note ?? '',
    };
  }
  async function portalPushOne(w: Workout) {
    const st = await portalLoadStore();
    if (!st.refresh && !portalSess) return;
    try {
      if (!(await portalRestore())) throw new Error('hors ligne');
      await portalUpsertLogs([portalRow(w, st)]);
      if (st.pending.includes(w.id)) await portalSaveStore({ pending: st.pending.filter((x) => x !== w.id) });
    } catch {
      if (!st.pending.includes(w.id)) await portalSaveStore({ pending: [...st.pending, w.id] });
    }
  }
  async function portalPushAll() {
    setPBusy(true); setPMsg('');
    try {
      if (!(await portalRestore())) throw new Error('Connecte-toi d’abord.');
      const st = await portalLoadStore();
      if (workouts.length === 0) { setPMsg('Aucune séance à envoyer.'); setPBusy(false); return; }
      await portalUpsertLogs(workouts.map((w) => portalRow(w, st)));
      await portalSaveStore({ pending: [] });
      setPMsg(`${workouts.length} séance(s) envoyée(s) au portail ✓`);
    } catch (e: any) { setPMsg(e?.message ?? 'Envoi impossible.'); }
    setPBusy(false);
  }
  // ---------- Messagerie (client <-> coach) ----------
  async function chatInit(): Promise<boolean> {
    if (!(await portalRestore())) { setChatInfo('Connecte-toi d’abord au portail (tuile « Portail »).'); return false; }
    if (chatPid.current) return true;
    const me = await portalGet('profiles?select=id&order=is_me.desc&limit=1');
    if (!me[0]) { setChatInfo('Ton compte n’est pas encore lié à ton profil. Demande à ton coach.'); return false; }
    chatPid.current = me[0].id;
    return true;
  }
  async function chatLoad() {
    try {
      if (!(await chatInit())) return;
      setChatInfo('');
      const L = await portalGet('messages?select=*&profile_id=eq.' + chatPid.current + '&order=created_at.asc&limit=500');
      setChatMsgs((old) => (old.length === L.length && old[old.length - 1]?.id === L[L.length - 1]?.id ? old : L));
      if (L.some((m) => m.sender === 'coach' && !m.read_at)) {
        await fetch(PORTAL_URL + '/rest/v1/messages?profile_id=eq.' + chatPid.current + '&sender=eq.coach&read_at=is.null', {
          method: 'PATCH', headers: { ...(await portalHeaders()), Prefer: 'return=minimal' }, body: JSON.stringify({ read_at: new Date().toISOString() }),
        }).catch(() => {});
        setChatUnread(0);
      }
    } catch (e: any) { setChatInfo(e?.message ?? 'Messagerie indisponible.'); }
  }
  async function chatSend() {
    const body = chatText.trim();
    if (!body) return;
    try {
      if (!(await chatInit())) return;
      const r = await fetch(PORTAL_URL + '/rest/v1/messages', {
        method: 'POST', headers: { ...(await portalHeaders()), Prefer: 'return=minimal' },
        body: JSON.stringify({ profile_id: chatPid.current, sender: 'client', body }),
      });
      if (!r.ok) { const j: any = await r.json().catch(() => ({})); throw new Error(j.message || 'Envoi refusé (' + r.status + ')'); }
      setChatText('');
      await chatLoad();
    } catch (e: any) { setChatInfo(e?.message ?? 'Envoi impossible.'); }
  }
  async function chatCountUnread() {
    try {
      if (!(await portalRestore())) return;
      const u = await portalGet('messages?select=id&sender=eq.coach&read_at=is.null');
      setChatUnread(u.length);
    } catch {}
  }
  useEffect(() => {
    if (screen !== 'chat') return;
    chatLoad();
    const t = setInterval(chatLoad, 6000);
    return () => clearInterval(t);
  }, [screen]);
  useEffect(() => {
    if (screen !== 'program' || !pLogged) return;
    chatCountUnread();
    const t = setInterval(chatCountUnread, 30000);
    return () => clearInterval(t);
  }, [screen, pLogged]);

  useEffect(() => {
    if (!ready) return;
    (async () => {
      const st = await portalLoadStore();
      if (st.lastKey && st.programId) setCurProgId(st.programId);
      try { const raw = await AsyncStorage.getItem(PROGS_KEY); if (raw) setPortalProgs(JSON.parse(raw)); } catch {}
      try { const raw = await AsyncStorage.getItem(LOCALPROGS_KEY); if (raw) setLocalProgs(JSON.parse(raw)); } catch {}
      try { const cl = await AsyncStorage.getItem(CURLOCAL_KEY); if (cl) setCurLocalId(cl); } catch {}
      try { const raw = await AsyncStorage.getItem(LOCALNUTRIS_KEY); if (raw) setLocalNutris(JSON.parse(raw)); } catch {}
      try { const cl = await AsyncStorage.getItem(CURLOCALN_KEY); if (cl) setCurLocalNId(cl); } catch {}
      let nKey = '';
      try { nKey = (await AsyncStorage.getItem(NUTRIID_KEY)) ?? ''; if (nKey) setCurNutriId(nKey.split('|')[0]); } catch {}
      try { const raw = await AsyncStorage.getItem(NUTRIS_KEY); if (raw) setPortalNutris(JSON.parse(raw)); } catch {}
      if (!st.refresh) return;
      setPEmail(st.email);
      if (!(await portalRestore())) return;
      setPLogged(true);
      try {
        const pend = workouts.filter((w) => st.pending.includes(w.id));
        if (pend.length) { await portalUpsertLogs(pend.map((w) => portalRow(w, st))); await portalSaveStore({ pending: [] }); }
        const { progs, profileId } = await portalFetchAllPrograms();
        setPortalProgs(progs);
        AsyncStorage.setItem(PROGS_KEY, JSON.stringify(progs)).catch(() => {});
        try {
          const npls = (await portalGet('nutrition_plans?is_active=eq.true&select=*&order=updated_at.desc&limit=12' + (profileId ? '&profile_id=eq.' + profileId : ''))).filter((x: any) => (x?.data?.days ?? []).length > 0);
          setPortalNutris(npls);
          AsyncStorage.setItem(NUTRIS_KEY, JSON.stringify(npls)).catch(() => {});
          if (nKey) {
            const nid = nKey.split('|')[0];
            const ncur = npls.find((x: any) => x.id === nid);
            if (ncur && ncur.id + '|' + ncur.updated_at !== nKey) {
              Alert.alert('Plan de nutrition mis à jour', `« ${ncur.name} » a changé dans le portail. Le recharger maintenant ?`, [
                { text: 'Plus tard', style: 'cancel' },
                { text: 'Recharger', onPress: () => nutriApply(ncur, 0) },
              ]);
            } else if (!ncur && npls.length > 0) {
              Alert.alert('Plan retiré du portail', `Ton plan de nutrition actuel n’est plus actif dans le portail. Charger « ${npls[0].name} » à la place ?`, [
                { text: 'Garder le mien', style: 'cancel' },
                { text: 'Charger', onPress: () => nutriPick(npls[0]) },
              ]);
            }
          }
        } catch {}
        if (st.lastKey && st.programId) {
          const cur = progs.find((x: any) => x.id === st.programId);
          if (cur && cur.id + '|' + cur.updated_at !== st.lastKey) {
            Alert.alert('Programme mis à jour', `« ${cur.name} » a changé dans le portail. Le recharger maintenant ?`, [
              { text: 'Plus tard', style: 'cancel' },
              { text: 'Recharger', onPress: () => portalApply(cur, profileId) },
            ]);
          } else if (!cur && progs.length > 0) {
            Alert.alert('Programme retiré du portail', `Ton programme actuel n’est plus actif dans le portail. Charger « ${progs[0].name} » à la place ?`, [
              { text: 'Garder le mien', style: 'cancel' },
              { text: 'Charger', onPress: () => portalApply(progs[0], profileId) },
            ]);
          }
        }
      } catch {}
    })();
  }, [ready]);

  useEffect(() => { if (screen === 'myprogs' && pLogged) refreshProgs(); }, [screen, pLogged]);
  useEffect(() => { if (screen === 'mynutris' && pLogged) refreshNutris(); }, [screen, pLogged]);

  function finishWorkout() {
    const existing = workouts.find((w) => w.date === todayStr() && w.dayIdx === dayIdx);
    setRpe(existing ? existing.rpe : 7);
    setFinishNote(existing?.note ?? '');
    setScreen('finish');
  }

  function saveWorkout() {
    const today = todayStr();
    const existing = workouts.find((x) => x.date === today && x.dayIdx === dayIdx);
    const base = computeWorkout(dayIdx, rpe, finishNote.trim());
    if (!base) return;
    // Mise à jour d'une séance déjà enregistrée: on garde son heure de fin et sa durée
    const w: Workout = existing
      ? {
          ...base,
          id: existing.id,
          startedAt: existing.startedAt,
          endedAt: existing.endedAt,
          durationMin: existing.durationMin,
          load: Math.round(rpe * existing.durationMin),
          kcal: estimateKcal(existing.durationMin, rpe, bodyLbValue()),
        }
      : base;
    setWorkouts((prev) =>
      [...prev.filter((x) => !(x.date === w.date && x.dayIdx === w.dayIdx)), w].slice(-500)
    );
    portalPushOne(w);
    setCalSel(w.date);
    setCalMonth({ y: parseInt(w.date.slice(0, 4), 10), m: parseInt(w.date.slice(5, 7), 10) - 1 });
    // Nouvelle séance: la prochaine devient la journée suivante (et reste là après la fermeture de l'app)
    if (!existing && plan.length > 0) {
      const n = (dayIdx + 1) % plan.length;
      setNextIdx(n);
      setDayIdx(n);
    }
    setScreen('program');
    Alert.alert(
      existing ? 'Séance mise à jour ✓' : 'Séance enregistrée ✓',
      `${w.durationMin} min · ${fmtNum(w.volumeLb)} lb · ≈ ${fmtNum(w.kcal)} kcal\nTu la retrouves dans le calendrier.`
    );
  }

  // ---------- Nutrition ----------
  function nutriTargets(): Targets | null {
    const age = parseInt(nAge, 10);
    const h = parseFloat(nHeight.replace(',', '.'));
    const wLb = parseFloat(nWeight.replace(',', '.'));
    if (!(age >= 14 && age <= 90 && h >= 120 && h <= 230 && wLb >= 80 && wLb <= 500)) return null;
    return calcNutrition(
      { sex: nSex, age, heightCm: h, bodyLb: wLb, factor: ACTIVITY[nActivity].factor },
      goal
    );
  }

  async function generateMeals() {
    const t = nutriTargets();
    if (!t) {
      setNError("Remplis l'âge, la taille (cm) et le poids (lb) pour calculer tes cibles.");
      return;
    }
    setNBusy(true);
    setNError('');
    try {
      const style = MEAL_STYLES[Math.floor(Math.random() * MEAL_STYLES.length)];
      const prompt = `Tu es un nutritionniste sportif (information générale, pas un avis médical). Crée un plan de repas pour UNE journée type d'une personne qui s'entraîne en musculation.
Objectif : ${goal}. Cibles de la journée : ${t.kcal} kcal, protéines ${t.protein} g, glucides ${t.carbs} g, lipides ${t.fat} g (à ±5 %).
Nombre de repas : ${nMeals} (ajoute des collations si besoin). Repas ${style}.
Préférences, allergies ou aliments à éviter : ${nPrefs.trim() || 'aucune'}.
Utilise des aliments courants et abordables au Québec, avec des quantités en grammes ou en unités usuelles. Varie les sources de protéines.
Réponds UNIQUEMENT en JSON valide : {"meals":[{"name":"Déjeuner","time":"7 h 30","items":[{"food":"Flocons d'avoine","qty":"80 g","kcal":300,"p":10,"c":54,"f":6}]}],"tips":["conseil court"]}`;
      const json = await callGemini(prompt, 2, 1.0);
      const meals: Meal[] = (json.meals ?? [])
        .map((m: any) => ({
          name: String(m.name ?? 'Repas'),
          time: String(m.time ?? ''),
          items: (m.items ?? []).map((x: any) => ({
            food: String(x.food ?? ''),
            qty: String(x.qty ?? ''),
            kcal: Number(x.kcal) || 0,
            p: Number(x.p) || 0,
            c: Number(x.c) || 0,
            f: Number(x.f) || 0,
          })),
        }))
        .filter((m: Meal) => m.items.length > 0);
      if (meals.length === 0) throw new Error('Plan de repas vide, réessaie.');
      setNPlan({ meals, tips: (json.tips ?? []).map((x: any) => String(x)).slice(0, 5) });
      setCurNutriId(''); AsyncStorage.removeItem(NUTRIID_KEY).catch(() => {});
      {
        const gp: MealPlan = { meals, tips: (json.tips ?? []).map((x: any) => String(x)).slice(0, 5) };
        const kc = Math.round(meals.reduce((a: number, m: Meal) => a + m.items.reduce((b, x) => b + x.kcal, 0), 0));
        const d = new Date();
        const nid = 'ln' + Date.now();
        const nm = `Plan généré · ${kc} kcal · ${d.getDate()}/${d.getMonth() + 1}`;
        setLocalNutris((prev) => { const nx = [{ id: nid, name: nm, plan: gp }, ...prev].slice(0, 6); AsyncStorage.setItem(LOCALNUTRIS_KEY, JSON.stringify(nx)).catch(() => {}); return nx; });
        setCurLocalNId(nid); AsyncStorage.setItem(CURLOCALN_KEY, nid).catch(() => {});
      }
    } catch (e: any) {
      setNError(e?.message ?? 'Impossible de générer le plan.');
    }
    setNBusy(false);
  }

  function finishCardio() {
    if (current) {
      const exId = current.ex.id;
      const today = todayStr();
      const minutes = parseInt(current.reps, 10) || 15;
      setHistory((prev) => ({
        ...prev,
        [exId]: [
          ...(prev[exId] ?? []).filter(
            (l) => !(l.date === today && (l.day === undefined || l.day === dayIdx))
          ),
          { date: today, day: dayIdx, done: true, sets: [{ weight: 0, reps: minutes }] },
        ],
      }));
    }
    setScreen('day');
  }

  function updateDay(fn: (items: Item[]) => Item[]) {
    setPlan(plan.map((d, i) => (i === dayIdx ? { ...d, items: fn(d.items) } : d)));
  }

  function openEdit(index: number, item: Item, from: ScreenName = 'day') {
    setReturnTo(from);
    setEditIdx(index);
    setEditSets(String(item.sets));
    setEditReps(item.cardio ? String(parseInt(item.reps, 10) || 15) : item.reps);
    setEditRest(String(item.rest ?? 90));
    setEditTempo(item.tempo ?? '');
    setEditSaved(false);
    setScreen('edit');
  }

  function saveEdit(close = true) {
    const it = plan[dayIdx]?.items[editIdx];
    if (it?.cardio) {
      const m = parseInt(editReps, 10) || 15;
      updateDay((items) =>
        items.map((x, i) => (i === editIdx ? { ...x, sets: 1, reps: `${m} min` } : x))
      );
    } else {
      const s = parseInt(editSets, 10) || 3;
      const r = editReps.trim() || '8-12';
      const restSec = Math.min(900, Math.max(10, parseInt(editRest, 10) || 90));
      updateDay((items) =>
        items.map((x, i) =>
          i === editIdx ? { ...x, sets: s, reps: r, rest: restSec, tempo: editTempo.trim() || undefined } : x
        )
      );
    }
    if (close) setScreen(returnTo);
    else setEditSaved(true);
  }

  function removeExercise(name: string) {
    Alert.alert('Supprimer cet exercice ?', `Retirer « ${name} » de cette journée.`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: () => {
          updateDay((items) => items.filter((_, i) => i !== editIdx));
          setScreen(returnTo);
        },
      },
    ]);
  }

  function openPicker(mode: PickerMode, from?: ScreenName) {
    setPickerMode(mode);
    setQuery('');
    setPickerMuscle('');
    if (from) setReturnTo(from);
    setScreen('picker');
  }

  function choose(ex: Exercise) {
    const s = slim(ex);
    if (pickerMode === 'replace') {
      updateDay((items) => items.map((it, i) => (i === editIdx ? { ...it, ex: s } : it)));
      setEditSaved(false);
      setScreen('edit'); // on reste dans la modification pour régler la durée / les séries du nouvel exercice
      return;
    }
    const newItem: Item =
      pickerMode === 'addCardio'
        ? { ex: s, sets: 1, reps: '15 min', cardio: true }
        : { ex: s, sets: 3, reps: '8-12', rest: 90 };
    const newIndex = plan[dayIdx]?.items.length ?? 0;
    updateDay((items) => [...items, newItem]);
    // Programme manuel: on règle tout de suite les séries, les reps et le repos
    if (returnTo === 'builder') openEdit(newIndex, newItem, 'builder');
    else setScreen(returnTo);
  }

  // ---------- Programme manuel ----------
  function startManualPlan() {
    const make = () => {
      const n = parseInt(days, 10) || 3;
      setPlan(Array.from({ length: n }, (_, i) => ({ name: `Jour ${i + 1}`, items: [] as Item[] })));
      setCurProgId(''); portalSaveStore({ lastKey: '', programId: '' });
      setAdaptInfo(null);
      setDayIdx(0);
      setNextIdx(0);
      setScreen('builder');
    };
    if (plan.length === 0) {
      make();
      return;
    }
    Alert.alert(
      'Créer un nouveau programme ?',
      'Ton programme actuel sera remplacé par un programme vide que tu bâtis toi-même.',
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Créer', style: 'destructive', onPress: make },
      ]
    );
  }

  function renameDay(idx: number, name: string) {
    setPlan(plan.map((d, i) => (i === idx ? { ...d, name } : d)));
  }

  function addDay() {
    setPlan([...plan, { name: `Jour ${plan.length + 1}`, items: [] }]);
    setDayIdx(plan.length);
  }

  function deleteDay() {
    if (plan.length <= 1) return;
    Alert.alert('Supprimer ce jour ?', 'Le jour et ses exercices seront retirés du programme.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: () => {
          setPlan(plan.filter((_, i) => i !== dayIdx));
          setDayIdx(0);
          setNextIdx(0);
        },
      },
    ]);
  }

  function moveItem(index: number, dir: number) {
    updateDay((items) => {
      const j = index + dir;
      if (j < 0 || j >= items.length) return items;
      const a = items.slice();
      [a[index], a[j]] = [a[j], a[index]];
      return a;
    });
  }

  function removeItemAt(index: number, name: string) {
    Alert.alert('Retirer cet exercice ?', `Retirer « ${name} » de ce jour.`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Retirer',
        style: 'destructive',
        onPress: () => updateDay((items) => items.filter((_, i) => i !== index)),
      },
    ]);
  }

  if (crash) {
    return (
      <Screen scroll mark={false}>
        <Text style={styles.title}>L'app s'est fermée sur une erreur</Text>
        <Text style={styles.sub}>
          Fais une capture d'écran de cette page et envoie-la pour qu'on corrige le problème.
        </Text>
        <View style={styles.panel}>
          <Text style={styles.wSub}>Message</Text>
          <Text style={styles.crashText}>{crash.msg}</Text>
          <Text style={styles.wSub}>Détails</Text>
          <Text style={styles.crashText}>{crash.stack}</Text>
        </View>
        <Pressable style={styles.button} onPress={() => setCrash(null)}>
          <Text style={styles.buttonText}>Continuer</Text>
        </Pressable>
      </Screen>
    );
  }

  if (!ready) {
    return (
      <Screen mark={false}>
        <ActivityIndicator color={C.accent} style={{ marginTop: 120 }} />
      </Screen>
    );
  }

  if (screen === 'adapt' && plan[dayIdx]) {
    const day = plan[dayIdx];
    const toggleIn = (list: string[], value: string, setter: (v: string[]) => void) =>
      setter(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
    const canGo = adaptAreas.length > 0 || adaptOpts.length > 0 || adaptText.trim() !== '';
    return (
      <Screen scroll>
        <Pressable onPress={() => setScreen('day')}>
          <Text style={styles.back}>‹ Retour à la séance</Text>
        </Pressable>
        <Text style={styles.title}>Adapter la séance</Text>
        <Text style={styles.sub}>
          Séance actuelle : {day.name}. Choisis ce qui te limite (une ou plusieurs zones) : l'app remplace les exercices à risque.
        </Text>

        <Text style={styles.label}>Zones à ménager</Text>
        <View style={[styles.chips, { marginBottom: 22 }]}>
          {AREA_RULES.map((r) => {
            const on = adaptAreas.includes(r.label);
            return (
              <Pressable
                key={r.label}
                onPress={() => toggleIn(adaptAreas, r.label, setAdaptAreas)}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{r.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>Autres ajustements</Text>
        <View style={[styles.chips, { marginBottom: 22 }]}>
          {ADAPT_OPTIONS.map((o) => {
            const on = adaptOpts.includes(o.key);
            return (
              <Pressable
                key={o.key}
                onPress={() => toggleIn(adaptOpts, o.key, setAdaptOpts)}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{o.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>Autre précision (optionnel)</Text>
        <TextInput
          style={[styles.inputFull, { marginBottom: 16 }]}
          value={adaptText}
          onChangeText={setAdaptText}
          placeholder="Ex: pas de banc libre, 25 min max..."
          placeholderTextColor={C.muted}
        />

        {adaptError !== '' && <Text style={styles.error}>{adaptError}</Text>}

        <Pressable
          style={[styles.button, (adaptBusy || !canGo) && { opacity: 0.5 }]}
          disabled={adaptBusy || !canGo}
          onPress={adaptCurrentDay}
        >
          {adaptBusy ? (
            <ActivityIndicator color={C.onAccent} />
          ) : (
            <Text style={styles.buttonText}>Adapter ma séance</Text>
          )}
        </Pressable>
        <Text style={styles.hint}>
          Ces choix sont une aide et ne remplacent pas l'avis d'un professionnel de la santé. En cas de douleur qui persiste, consulte.
        </Text>
      </Screen>
    );
  }
  if (screen === 'stats') {
    const exMap: Record<string, Exercise> = {};
    for (const d of plan) for (const it of d.items) exMap[it.ex.id] = it.ex;
    for (const e of all) if (!exMap[e.id]) exMap[e.id] = e;

    const muscleSets: Record<string, number> = {};
    const weekDates = new Set<string>();
    for (const w of workouts) if (isThisWeek(w.date)) weekDates.add(w.date + '#' + w.dayIdx);
    const records: { id: string; name: string; best1RM: number; bestSet: string }[] = [];

    for (const exId of Object.keys(history)) {
      const logs = history[exId] ?? [];
      const ex = exMap[exId];
      if (!ex || ex.category === 'cardio') continue;

      const st = getExerciseStats(logs);
      if (st.best1RM > 0) {
        records.push({ id: exId, name: ex.name, best1RM: st.best1RM, bestSet: st.bestSet });
      }

      for (const log of logs) {
        if (isThisWeek(log.date)) {
          const m = muscleLabel(ex.primaryMuscles[0] ?? 'Autre');
          muscleSets[m] = (muscleSets[m] ?? 0) + log.sets.length;
        }
      }
    }

    const muscleList = Object.entries(muscleSets).sort((a, b) => b[1] - a[1]);
    const maxSets = muscleList.length > 0 ? Math.max(...muscleList.map((x) => x[1]), 12) : 12;
    records.sort((a, b) => b.best1RM - a.best1RM);

    return (
      <Screen scroll>
        <Pressable onPress={() => setScreen('program')}>
          <Text style={styles.back}>‹ Accueil</Text>
        </Pressable>
        <Text style={styles.title}>Statistiques</Text>
        <Text style={styles.sub}>Ton travail de la semaine et tes records</Text>

        <View style={styles.kpiRow}>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiNum}>{weekDates.size}</Text>
            <Text style={styles.kpiLabel}>Séances (7j)</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiNum}>
              {muscleList.reduce((acc, x) => acc + x[1], 0)}
            </Text>
            <Text style={styles.kpiLabel}>Séries (7j)</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiNum}>{records.length}</Text>
            <Text style={styles.kpiLabel}>Exercices suivis</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Travail par muscle (7 derniers jours)</Text>
        <View style={styles.panel}>
          {muscleList.length === 0 ? (
            <Text style={styles.sub}>
              Complète une première séance pour voir la répartition par muscle.
            </Text>
          ) : (
            muscleList.map(([muscle, count]) => {
              const pct = Math.min(100, Math.round((count / maxSets) * 100));
              return (
                <View key={muscle} style={{ marginBottom: 14 }}>
                  <View style={styles.barHeader}>
                    <Text style={styles.barMuscle}>{muscle}</Text>
                    <Text style={styles.barCount}>{count} séries</Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${pct}%` }]} />
                  </View>
                </View>
              );
            })
          )}
        </View>

        <Text style={styles.sectionTitle}>Tes records (charge maximale estimée)</Text>
        {records.length === 0 ? (
          <View style={styles.panel}>
            <Text style={styles.sub}>Aucun record enregistré pour l'instant.</Text>
          </View>
        ) : (
          records.slice(0, 12).map((r) => (
            <View key={r.id} style={styles.prCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.exName}>{r.name}</Text>
                <Text style={styles.sub}>Meilleure série : {r.bestSet}</Text>
              </View>
              <View style={styles.prBadge}>
                <Text style={styles.prBadgeLabel}>MAX EST.</Text>
                <Text style={styles.prBadgeVal}>{r.best1RM} lb</Text>
              </View>
            </View>
          ))
        )}
      </Screen>
    );
  }

  // ---------- Créer / modifier mon programme (manuel) ----------
  if (screen === 'builder') {
    const day = plan[dayIdx] ?? plan[0];
    const hasAny = plan.some((d) => d.items.length > 0);
    if (day) {
      return (
        <Screen scroll>
          <Pressable onPress={() => setScreen(hasAny ? 'program' : 'profile')}>
            <Text style={styles.back}>‹ {hasAny ? 'Accueil' : 'Profil'}</Text>
          </Pressable>
          <Text style={styles.title}>Mon programme</Text>
          <Text style={styles.sub}>
            Ajoute tes jours, puis tes exercices avec les séries, les répétitions et le repos.
          </Text>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 0, height: 58, marginBottom: 14 }}
            contentContainerStyle={{ gap: 8, alignItems: 'center' }}
          >
            {plan.map((d, i) => {
              const active = i === dayIdx;
              return (
                <Pressable
                  key={i}
                  onPress={() => setDayIdx(i)}
                  style={[styles.dayTab, active && styles.dayTabOn]}
                >
                  <Text style={[styles.dayTabText, active && styles.dayTabTextOn]}>Jour {i + 1}</Text>
                </Pressable>
              );
            })}
            <Pressable onPress={addDay} style={styles.dayTab}>
              <Text style={styles.dayTabText}>＋ Jour</Text>
            </Pressable>
          </ScrollView>

          <Text style={styles.label}>Nom du jour</Text>
          <TextInput
            style={[styles.inputFull, { marginBottom: 16 }]}
            value={day.name}
            onChangeText={(txt) => renameDay(dayIdx, txt)}
            placeholder="Ex: Pectoraux et triceps"
            placeholderTextColor={C.muted}
          />

          <Text style={styles.label}>Exercices ({day.items.length})</Text>
          {day.items.length === 0 && (
            <Text style={styles.sub}>Aucun exercice pour l'instant. Touche « Ajouter un exercice ».</Text>
          )}
          {day.items.map((item, index) => (
            <View key={item.ex.id + index} style={styles.bRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.exName}>{item.ex.name}</Text>
                <Text style={styles.exMeta}>
                  {item.cardio
                    ? `Cardio · ${item.reps}`
                    : `${item.sets} séries · ${repsText(item.reps)} · ⏱ ${formatTime(item.rest ?? 90)}`}
                </Text>
              </View>
              <View style={styles.bBtns}>
                <Pressable onPress={() => moveItem(index, -1)} hitSlop={6} style={styles.miniBtn}>
                  <Text style={styles.miniBtnText}>▲</Text>
                </Pressable>
                <Pressable onPress={() => moveItem(index, 1)} hitSlop={6} style={styles.miniBtn}>
                  <Text style={styles.miniBtnText}>▼</Text>
                </Pressable>
                <Pressable onPress={() => openEdit(index, item, 'builder')} hitSlop={6} style={styles.miniBtn}>
                  <Text style={[styles.miniBtnText, { color: C.accentText }]}>✎</Text>
                </Pressable>
                <Pressable onPress={() => removeItemAt(index, item.ex.name)} hitSlop={6} style={styles.miniBtn}>
                  <Text style={[styles.miniBtnText, { color: C.red }]}>✕</Text>
                </Pressable>
              </View>
            </View>
          ))}

          <Pressable style={styles.outline} onPress={() => openPicker('add', 'builder')}>
            <Text style={styles.outlineText}>+ Ajouter un exercice</Text>
          </Pressable>
          <Pressable style={styles.outline} onPress={() => openPicker('addCardio', 'builder')}>
            <Text style={styles.outlineText}>+ Ajouter du cardio</Text>
          </Pressable>

          <Pressable
            style={[styles.button, { marginTop: 10 }]}
            onPress={() => {
              if (!hasAny) {
                Alert.alert('Programme vide', 'Ajoute au moins un exercice avant de terminer.');
                return;
              }
              setScreen('program');
            }}
          >
            <Text style={styles.buttonText}>Terminer : utiliser ce programme</Text>
          </Pressable>

          {plan.length > 1 && (
            <Pressable onPress={deleteDay}>
              <Text style={styles.dangerText}>Supprimer ce jour</Text>
            </Pressable>
          )}
        </Screen>
      );
    }
  }

  if (screen === 'picker') {
    const q = query.trim().toLowerCase();
    const curItem = pickerMode === 'replace' ? plan[dayIdx]?.items[editIdx] : undefined;
    const cur = curItem?.ex;
    const cardioMode = pickerMode === 'addCardio' || !!curItem?.cardio;
    const manual = returnTo === 'builder';
    const byName = (a: Exercise, b: Exercise) => a.name.localeCompare(b.name);
    let results: Exercise[];
    if (cardioMode) {
      const pool = all.filter((e) => e.category === 'cardio');
      results = (q ? pool.filter((e) => e.name.toLowerCase().includes(q)) : pool).sort(byName);
    } else {
      const strength = all.filter((e) => e.category === 'strength');
      if (q || pickerMuscle) {
        results = strength
          .filter(
            (e) =>
              (!q || e.name.toLowerCase().includes(q)) &&
              (!pickerMuscle || (e.primaryMuscles[0] ?? '') === pickerMuscle)
          )
          .sort(byName);
      } else if (manual) {
        results = strength.slice().sort(byName);
      } else {
        const pool = candidates(all, gear, level);
        results = cur
          ? pool.filter((e) => e.id !== cur.id && e.primaryMuscles[0] === cur.primaryMuscles[0])
          : pool;
      }
    }
    results = results.slice(0, 80);

    const title =
      pickerMode === 'replace' ? 'Remplacer par…'
      : pickerMode === 'addCardio' ? 'Ajouter du cardio'
      : 'Ajouter un exercice';

    return (
      <Screen>
        <Pressable onPress={() => setScreen(pickerMode === 'replace' ? 'edit' : returnTo)}>
          <Text style={styles.back}>‹ Retour</Text>
        </Pressable>
        <Text style={styles.title}>{title}</Text>
        <TextInput
          style={[styles.inputFull, { marginBottom: 8 }]}
          value={query}
          onChangeText={setQuery}
          placeholder="Chercher (en anglais: bench, squat, curl)"
          placeholderTextColor={C.muted}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {!cardioMode && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 0, height: 44, marginBottom: 6 }}
            contentContainerStyle={{ gap: 8, alignItems: 'center' }}
          >
            {['', ...PICKER_MUSCLES].map((m) => {
              const on = pickerMuscle === m;
              return (
                <Pressable
                  key={m || 'all'}
                  onPress={() => setPickerMuscle(m)}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>
                    {m ? muscleLabel(m) : 'Tous'}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        <Text style={styles.sub}>
          {cardioMode
            ? 'Exercices de cardio'
            : q || pickerMuscle
              ? `${results.length} résultat(s)`
              : manual
                ? 'Tous les exercices (A → Z). Choisis un muscle pour filtrer.'
                : cur
                  ? `Suggestions pour le même muscle (${muscleLabel(cur.primaryMuscles[0] ?? '')})`
                  : 'Suggestions selon ton profil'}
        </Text>
        {loading && <ActivityIndicator color={C.accent} />}
        <FlatList
          data={results}
          keyExtractor={(e) => e.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <Pressable style={styles.exRow} onPress={() => choose(item)}>
              {item.images[0] && (
                <Image
                  source={{ uri: /^https?:/.test(item.images[0]) ? item.images[0] : BASE + 'exercises/' + item.images[0] }}
                  style={styles.thumb}
                />
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.exName}>{item.name}</Text>
                <Text style={styles.sub}>{item.primaryMuscles.map(muscleLabel).join(', ')}</Text>
              </View>
            </Pressable>
          )}
        />
      </Screen>
    );
  }

  if (screen === 'edit') {
    const it = plan[dayIdx]?.items[editIdx];
    if (it) {
      return (
        <Screen scroll>
          <Pressable onPress={() => setScreen(returnTo)}>
            <Text style={styles.back}>‹ Retour</Text>
          </Pressable>
          <Text style={styles.title}>{it.ex.name}</Text>
          <Text style={styles.sub}>
            {it.cardio ? 'Cardio' : it.ex.primaryMuscles.map(muscleLabel).join(', ')}
          </Text>

          {it.cardio ? (
            <View style={{ marginBottom: 16 }}>
              <Text style={styles.label}>Durée (minutes)</Text>
              <TextInput
                style={styles.inputFull}
                value={editReps}
                onChangeText={setEditReps}
                keyboardType="number-pad"
                placeholderTextColor={C.muted}
              />
            </View>
          ) : (
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Séries</Text>
                <TextInput
                  style={styles.inputFull}
                  value={editSets}
                  onChangeText={setEditSets}
                  keyboardType="number-pad"
                  placeholderTextColor={C.muted}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Reps (ex: 8-12)</Text>
                <TextInput
                  style={styles.inputFull}
                  value={editReps}
                  onChangeText={setEditReps}
                  keyboardType="numbers-and-punctuation"
                  placeholderTextColor={C.muted}
                />
              </View>
            </View>
          )}

          {!it.cardio && (
            <View style={{ marginBottom: 16 }}>
              <Text style={styles.label}>Temps de repos (secondes)</Text>
              <TextInput
                style={styles.inputFull}
                value={editRest}
                onChangeText={setEditRest}
                keyboardType="number-pad"
                placeholder="90"
                placeholderTextColor={C.muted}
              />
              <View style={[styles.chips, { marginTop: 10 }]}>
                {[45, 60, 90, 120, 180].map((sec) => {
                  const on = editRest === String(sec);
                  return (
                    <Pressable
                      key={sec}
                      onPress={() => setEditRest(String(sec))}
                      style={[styles.chip, on && styles.chipOn]}
                    >
                      <Text style={[styles.chipText, on && styles.chipTextOn]}>{formatTime(sec)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {!it.cardio && (
            <View style={{ marginBottom: 16 }}>
              <Text style={styles.label}>Tempo (descente - pause - montée)</Text>
              <TextInput
                style={styles.inputFull}
                value={editTempo}
                onChangeText={setEditTempo}
                placeholder={tempoFor(it)}
                placeholderTextColor={C.muted}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <View style={[styles.chips, { marginTop: 10 }]}>
                {['3-2-1', '2-2-2', '2-2-1', '1-1-1', '2-1-2', '3-1-1'].map((tp) => {
                  const on = editTempo === tp;
                  return (
                    <Pressable
                      key={tp}
                      onPress={() => setEditTempo(tp)}
                      style={[styles.chip, on && styles.chipOn]}
                    >
                      <Text style={[styles.chipText, on && styles.chipTextOn]}>{tp}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={[styles.hint, { marginTop: 8 }]}>
                Ex. 3-1-1 : 3 secondes à la descente, 1 seconde de pause, 1 seconde à la montée.
              </Text>
            </View>
          )}

          <Pressable style={styles.button} onPress={() => saveEdit(returnTo === 'builder')}>
            <Text style={styles.buttonText}>Enregistrer</Text>
          </Pressable>
          {editSaved && <Text style={styles.savedOk}>✓ Enregistré. Tu peux encore changer l'exercice ou la durée.</Text>}
          <Pressable style={styles.outline} onPress={() => saveEdit(true)}>
            <Text style={styles.outlineText}>Enregistrer et revenir à la journée</Text>
          </Pressable>
          <Pressable style={styles.outline} onPress={() => openPicker('replace')}>
            <Text style={styles.outlineText}>Remplacer par un autre exercice</Text>
          </Pressable>
          <Pressable onPress={() => removeExercise(it.ex.name)}>
            <Text style={styles.dangerText}>Supprimer de la journée</Text>
          </Pressable>
        </Screen>
      );
    }
  }
  if (screen === 'exercise' && current && current.cardio) {
    const logs = history[current.ex.id] ?? [];
    const doneToday = isDoneToday(current.ex.id);
    return (
      <Screen scroll>
        <Pressable onPress={() => setScreen('day')}>
          <Text style={styles.back}>← Retour</Text>
        </Pressable>
        <Text style={styles.title}>{current.ex.name}</Text>
        <Text style={styles.sub}>Cardio · durée visée: {current.reps}</Text>

        {renderVisual(current.ex)}

        <Pressable
          style={[styles.videoBtn, ytBusy && { opacity: 0.6 }]}
          onPress={() => openVideo(current.ex)}
          disabled={ytBusy}
        >
          {ytBusy ? (
            <ActivityIndicator color={C.accentText} />
          ) : (
            <Text style={styles.videoBtnText}>▶ Voir la vidéo de l'exercice</Text>
          )}
        </Pressable>

        {renderMedia(current.ex)}
        <NoteBox value={notes[current.ex.id] ?? ''} onChange={(txt) => setNote(current.ex.id, txt)} />

        {doneToday && (
          <View style={styles.tip}>
            <Text style={styles.tipText}>✅ Complété aujourd'hui !</Text>
          </View>
        )}
        <Pressable style={styles.button} onPress={finishCardio}>
          <Text style={styles.buttonText}>
            {doneToday ? 'Cardio déjà terminé ✓' : 'Marquer le cardio comme terminé'}
          </Text>
        </Pressable>
      </Screen>
    );
  }

if (screen === 'exercise' && current) {

    const logs = history[current.ex.id] ?? [];
    const todayKey = todayStr();
    const prevLogs = logs.filter(
      (l) => !(l.date === todayKey && (l.day === undefined || l.day === dayIdx))
    );
    const lastLog = prevLogs[prevLogs.length - 1];
    const tip = suggest(prevLogs, current.reps);
    const stats = getExerciseStats(logs);
    const tempoStr = tempoFor(current);
    const dayItems = plan[dayIdx]?.items ?? [];
    const exPos = dayItems.findIndex((it) => it.ex.id === current.ex.id);
    const isLast = exPos < 0 || exPos + 1 >= dayItems.length;
    const noteText = notes[current.ex.id] ?? '';
    // Une série supplémentaire n'apparaît que si on touche le bouton en dessous de la dernière série
    const extraOn = extraKey === `${current.ex.id}:${sets.length}`;
    const totalCards = sets.length < current.sets ? current.sets : sets.length + (extraOn ? 1 : 0);

    const footer = (
      <View>
        {autoMode && (
          <Text style={styles.autoInfo}>
            ▶ Lecture automatique · exercice {exPos + 1} sur {dayItems.length}
          </Text>
        )}
        <View style={styles.footerRow}>
          {autoMode && (
            <Pressable
              style={styles.footerQuit}
              onPress={() => { setAutoMode(false); setRestLeft(null); setScreen('day'); }}
            >
              <Text style={styles.footerQuitText}>✕ Quitter</Text>
            </Pressable>
          )}
          <Pressable style={styles.footerNext} onPress={nextExercise}>
            <Text style={styles.footerNextText}>{isLast ? '✓ Terminer l’exercice' : 'Exercice suivant ›'}</Text>
          </Pressable>
        </View>
      </View>
    );

    const header = (
      <View style={styles.exoHead}>
        <Pressable
          style={styles.backSmall}
          onPress={() => { setAutoMode(false); setRestLeft(null); setScreen('day'); }}
        >
          <Text style={styles.backSmallText}>‹ Retour</Text>
        </Pressable>
        <Text style={styles.exoTitle} numberOfLines={2}>{current.ex.name}</Text>
      </View>
    );

    return (
      <Screen scroll footer={footer} header={header}>
        <View style={styles.exoMedia}>{renderVisual(current.ex)}</View>

        <View style={styles.metaStrip}>
          <View style={styles.metaPill}>
            <Text style={styles.metaPillText}>{muscleLabel(current.ex.primaryMuscles[0] ?? '')}</Text>
          </View>
          <View style={[styles.metaPill, { borderColor: C.accent }]}>
            <Text style={[styles.metaPillText, { color: C.flame }]}>
              {current.sets} × {repsText(current.reps)}
            </Text>
          </View>
          {stats.best1RM > 0 && (
            <View style={styles.metaPill}>
              <Text style={styles.metaPillText}>Max estimé : {stats.best1RM} lb</Text>
            </View>
          )}
        </View>

        <View style={styles.exoChips}>
          <Pressable
            style={[styles.exoChip, { borderColor: C.accent }, ytBusy && { opacity: 0.6 }]}
            onPress={() => { setVidTried(current.ex.id); openVideo(current.ex); }}
            disabled={ytBusy}
          >
            {ytBusy ? <ActivityIndicator color={C.accentText} /> : <Text style={styles.exoChipIcon}>▶</Text>}
            <Text style={styles.exoChipText}>Vidéo</Text>
          </Pressable>
          <Pressable style={[styles.exoChip, histOpen && styles.exoChipOn]} onPress={() => setHistOpen((o) => !o)}>
            <Text style={styles.exoChipIcon}>📊</Text>
            <Text style={styles.exoChipText}>Historique</Text>
          </Pressable>
          <Pressable
            style={[styles.exoChip, (noteOpen || noteText !== '') && styles.exoChipOn]}
            onPress={() => setNoteOpen((o) => !o)}
          >
            <Text style={styles.exoChipIcon}>📝</Text>
            <Text style={styles.exoChipText}>Note</Text>
          </Pressable>
          <Pressable style={[styles.exoChip, moreOpen && styles.exoChipOn]} onPress={() => setMoreOpen((o) => !o)}>
            <Text style={styles.exoChipIcon}>⋯</Text>
            <Text style={styles.exoChipText}>Plus</Text>
          </Pressable>
        </View>

        {vidTried === current.ex.id && (
          <View style={styles.vidRow}>
            <Text style={styles.vidAsk}>Ce n'est pas la bonne vidéo ?</Text>
            <Pressable style={[styles.vidNext, ytBusy && { opacity: 0.6 }]} onPress={() => nextVideo(current.ex)} disabled={ytBusy}>
              <Text style={styles.vidNextText}>⏭ Vidéo suivante</Text>
            </Pressable>
            <Pressable
              style={styles.vidOk}
              onPress={() => {
                const id = curVid[current.ex.id] || videos[current.ex.id];
                if (id) {
                  setVidTried('');
                  chooseVideo(current.ex, id);
                } else {
                  Alert.alert('Vidéo', "Ouvre d'abord une vidéo avec « Vidéo » ou « Vidéo suivante », puis touche « C'est la bonne ».");
                }
              }}
            >
              <Text style={styles.vidOkText}>✓ C'est la bonne</Text>
            </Pressable>
            {cands[current.ex.id] && candPos[current.ex.id] !== undefined && candPos[current.ex.id] >= 0 && cands[current.ex.id][candPos[current.ex.id]] && (
              <Text style={styles.vidInfo} numberOfLines={2}>
                Vidéo {candPos[current.ex.id] + 1} sur {cands[current.ex.id].length} · {cands[current.ex.id][candPos[current.ex.id]].ch}
              </Text>
            )}
          </View>
        )}

        {(noteOpen || noteText !== '') && (
          <TextInput
            style={styles.exoNote}
            value={noteText}
            onChangeText={(txt) => setNote(current.ex.id, txt)}
            placeholder="📝 Note (ex.: machine #14, siège au cran 4)"
            placeholderTextColor={C.muted}
            multiline
          />
        )}

        {histOpen && (
          <View style={styles.panel}>
            <Text style={styles.wSub}>Historique de l'exercice</Text>
            {logs.length === 0 && (
              <Text style={styles.sub}>Aucune séance enregistrée pour cet exercice.</Text>
            )}
            {logs
              .slice()
              .reverse()
              .slice(0, 10)
              .map((l, i) => {
                const vol = l.sets.reduce((a, s) => a + s.weight * s.reps, 0);
                return (
                  <View key={l.date + i} style={styles.histRow}>
                    <View style={styles.histHead}>
                      <Text style={styles.histDate}>{prettyDate(l.date)}</Text>
                      {vol > 0 && <Text style={styles.histVol}>{fmtNum(vol)} lb de volume</Text>}
                    </View>
                    {l.sets.map((s, k) => (
                      <View key={k} style={styles.histSetLine}>
                        <Text style={styles.histSetNum}>Série {k + 1}</Text>
                        <Text style={styles.histSets}>
                          {s.weight > 0 ? `${s.weight} lb × ${s.reps}` : `${s.reps} reps`}
                        </Text>
                      </View>
                    ))}
                  </View>
                );
              })}
          </View>
        )}

        {moreOpen && (
          <View>
            <Pressable
              style={styles.voicePill}
              onPress={() => {
                if (voiceOn) Speech.stop();
                setVoiceOn((v) => !v);
              }}
            >
              <Text style={styles.voicePillText}>
                {voiceOn ? '🔊 Voix du minuteur : activée' : '🔇 Voix du minuteur : désactivée'}
              </Text>
            </Pressable>
            <Pressable
              style={styles.pickOpenBtn}
              onPress={() => (pickList === null ? loadVideoChoices(current.ex) : setPickList(null))}
              disabled={pickBusy}
            >
              {pickBusy ? (
                <ActivityIndicator color={C.accentText} />
              ) : (
                <Text style={styles.pickOpenText}>
                  {pickList === null ? '🎬 Choisir la bonne vidéo (DeltaBolic / Bodybuilding.com)' : '✕ Fermer la liste de vidéos'}
                </Text>
              )}
            </Pressable>
            {pickList !== null && !pickBusy && pickList.length === 0 && (
              <Text style={styles.sub}>Aucune vidéo trouvée chez ces chaînes. Utilise « Ajouter un lien vidéo » ci-dessous.</Text>
            )}
            {pickList !== null &&
              pickList.map((v) => (
                <View key={v.id} style={styles.pickRow}>
                  <Pressable onPress={() => Linking.openURL(`https://www.youtube.com/watch?v=${v.id}`).catch(() => {})}>
                    {v.thumb ? <Image source={{ uri: v.thumb }} style={styles.pickThumb} /> : <View style={styles.pickThumb} />}
                  </Pressable>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pickTitle} numberOfLines={3}>{v.title}</Text>
                    <Text style={styles.pickCh}>{v.ch}</Text>
                    <View style={styles.pickBtns}>
                      <Pressable
                        style={styles.pickView}
                        onPress={() => Linking.openURL(`https://www.youtube.com/watch?v=${v.id}`).catch(() => {})}
                      >
                        <Text style={styles.pickViewText}>▶ Voir</Text>
                      </Pressable>
                      <Pressable style={styles.pickChoose} onPress={() => chooseVideo(current.ex, v.id)}>
                        <Text style={styles.pickChooseText}>✓ Choisir</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              ))}
            {renderMedia(current.ex)}
          </View>
        )}

        {false && lastLog && (
          <View style={styles.exoLast}>
            <Text style={styles.exoLastText} numberOfLines={2}>
              Dernière fois ({prettyDate(lastLog.date)}) : {lastLog.sets.map((s) => `${s.weight} lb × ${s.reps}`).join(' · ')}
            </Text>
          </View>
        )}

        {tip && (
          <View style={styles.exoTip}>
            <Text style={styles.exoTipText}>⚡ {tip.text}</Text>
          </View>
        )}

        {restLeft !== null && (
          <View style={styles.exoTimer}>
            <View>
              <Text style={styles.timerLabel}>RÉCUP.</Text>
              <Text style={styles.timerValue}>{formatTime(restLeft)}</Text>
            </View>
            <View style={styles.timerBtns}>
              <Pressable style={styles.timerBtn} onPress={() => setRestLeft((r) => Math.max(5, (r ?? 0) - 15))}>
                <Text style={styles.timerBtnText}>-15s</Text>
              </Pressable>
              <Pressable style={styles.timerBtn} onPress={() => setRestLeft((r) => (r ?? 0) + 15)}>
                <Text style={styles.timerBtnText}>+15s</Text>
              </Pressable>
              <Pressable style={[styles.timerBtn, { borderColor: C.muted }]} onPress={() => setRestLeft(null)}>
                <Text style={[styles.timerBtnText, { color: C.muted }]}>Passer</Text>
              </Pressable>
            </View>
          </View>
        )}

        {Array.from({ length: totalCards }, (_, i) => {
          const isExtra = i >= current.sets;
          const label = isExtra ? 'Série complémentaire' : 'Série';

          // 1) Série déjà faite
          if (i < sets.length) {
            const item = sets[i];
            return (
              <View key={item.id} style={styles.serCard}>
                <View style={styles.serHead}>
                  <Text style={styles.serNum}>{i + 1}</Text>
                  <Text style={styles.serLabel}>{label}</Text>
                  <Text style={styles.serDone}>{item.weight} lb × {item.reps}</Text>
                  <View style={styles.serCheck}>
                    <Text style={styles.serCheckText}>✓</Text>
                  </View>
                  <Pressable onPress={() => confirmRemoveSet(item.id)} hitSlop={12}>
                    <Text style={styles.setX}>✕</Text>
                  </Pressable>
                </View>
                <View style={styles.exoEffort}>
                  {(['facile', 'bien', 'dur'] as Effort[]).map((eff) => {
                    const active = item.effort === eff;
                    const lab = eff === 'facile' ? 'Facile' : eff === 'bien' ? 'Bien' : 'Dur';
                    return (
                      <Pressable
                        key={eff}
                        onPress={() => setEffort(item.id, eff)}
                        style={[styles.exoEffortPill, active && styles.effortPillOn]}
                      >
                        <Text style={[styles.exoEffortText, active && styles.effortTextOn]}>{lab}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            );
          }

          // 2) Série à faire maintenant
          if (i === sets.length) {
            return (
              <View key={'act' + i} style={[styles.serCard, styles.serCardActive]}>
                <View style={styles.serHead}>
                  <Text style={styles.serNum}>{i + 1}</Text>
                  <Text style={[styles.serLabel, { flex: 1 }]}>{label}</Text>
                  <Pressable style={styles.serValidate} onPress={addSet}>
                    <Text style={styles.serValidateText}>✓ Valider</Text>
                  </Pressable>
                </View>
                <View style={styles.exoSteppers}>
                  <View style={styles.exoCol}>
                    <Text style={styles.exoColLabel}>Reps</Text>
                    <View style={styles.stepperC}>
                      <Pressable style={styles.stepBtnC} onPress={() => bumpReps(-1)} hitSlop={4}>
                        <Text style={styles.stepBtnText}>−</Text>
                      </Pressable>
                      <TextInput
                        style={styles.stepInputC}
                        value={reps}
                        onChangeText={setReps}
                        placeholder={current.reps}
                        placeholderTextColor={C.muted}
                        keyboardType="number-pad"
                        selectTextOnFocus
                      />
                      <Pressable style={styles.stepBtnC} onPress={() => bumpReps(1)} hitSlop={4}>
                        <Text style={styles.stepBtnText}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                  <View style={styles.exoCol}>
                    <Text style={styles.exoColLabel}>Charge (lb)</Text>
                    <View style={styles.stepperC}>
                      <Pressable style={styles.stepBtnC} onPress={() => bumpWeight(-5)} hitSlop={4}>
                        <Text style={styles.stepBtnText}>−</Text>
                      </Pressable>
                      <TextInput
                        style={styles.stepInputC}
                        value={weight}
                        onChangeText={setWeight}
                        placeholder="lb"
                        placeholderTextColor={C.muted}
                        keyboardType="decimal-pad"
                        selectTextOnFocus
                      />
                      <Pressable style={styles.stepBtnC} onPress={() => bumpWeight(5)} hitSlop={4}>
                        <Text style={styles.stepBtnText}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
                <View style={styles.serInfoRow}>
                  <Text style={styles.serInfoLabel}>Récup.</Text>
                  <View style={styles.exoInfoPill}>
                    <Text style={styles.exoInfoText}>⏱ {formatTime(current.rest ?? 90)}</Text>
                  </View>
                  <Text style={[styles.serInfoLabel, { marginLeft: 14 }]}>Tempo</Text>
                  <View style={styles.exoInfoPill}>
                    <Text style={styles.exoInfoText}>{tempoStr}</Text>
                  </View>
                </View>
              </View>
            );
          }

          // 3) Séries à venir
          return (
            <View key={'fut' + i} style={[styles.serCard, { opacity: 0.55 }]}>
              <View style={styles.serHead}>
                <Text style={styles.serNum}>{i + 1}</Text>
                <Text style={styles.serLabel}>{label}</Text>
                <Text style={styles.serDone}>{repsText(current.reps)}</Text>
              </View>
            </View>
          );
        })}

        {sets.length >= current.sets && !extraOn && (
          <Pressable
            style={styles.extraBtn}
            onPress={() => setExtraKey(`${current.ex.id}:${sets.length}`)}
          >
            <Text style={styles.extraBtnText}>+ Série supplémentaire</Text>
          </Pressable>
        )}
      </Screen>
    );
  }

  if (screen === 'day' && plan[dayIdx]) {
    const day = plan[dayIdx];
    const today = todayStr();
    const totalSets = day.items.reduce((acc, it) => acc + (it.cardio ? 0 : it.sets), 0);
    const doneCount = day.items.filter((it) => isDoneToday(it.ex.id)).length;
    const allDone = day.items.length > 0 && doneCount === day.items.length;
    const savedToday = workouts.find((w) => w.date === today && w.dayIdx === dayIdx);

    return (
      <Screen>
        <View style={styles.topBar}>
          <Pressable onPress={() => setScreen('program')}>
            <Text style={styles.back}>‹ Accueil</Text>
          </Pressable>
          <Pressable style={styles.statsPill} onPress={() => setScreen('stats')}>
            <Text style={styles.statsPillText}>📊 Mes progrès</Text>
          </Pressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0, height: 58, marginBottom: 14 }}
          contentContainerStyle={{ gap: 8, alignItems: 'center' }}
        >
          {plan.map((d, i) => {
            const active = i === dayIdx;
            return (
              <Pressable
                key={d.name + i}
                onPress={() => setDayIdx(i)}
                style={[styles.dayTab, active && styles.dayTabOn]}
              >
                <Text style={[styles.dayTabText, active && styles.dayTabTextOn]}>
                  Jour {i + 1}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.dayHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.dayTitle} numberOfLines={3}>{day.name}</Text>
            <Text style={styles.sub}>
              {day.items.length} exercices · {totalSets} séries · {doneCount}/{day.items.length} complétés
            </Text>
          </View>
        </View>

        {!curProgId && (
          <Pressable style={styles.adaptBigBtn} onPress={() => setScreen('adapt')}>
            <Text style={styles.adaptBigText}>⚡ Adapter la séance à mes douleurs</Text>
          </Pressable>
        )}

        <Pressable style={styles.autoBtn} onPress={startAuto}>
          <Text style={styles.autoBtnText}>{day.items.some((it) => { const l = todayLogOf(it.ex.id); return !!l && (l.sets.length > 0 || isLogDone(l)); }) ? '▶ Continuer la séance' : '▶ Lecture automatique de la séance'}</Text>
        </Pressable>


        {adaptInfo &&
          adaptInfo.idx === dayIdx &&
          (adaptFull ? (
            <View style={styles.adaptCard}>
              <Text style={styles.adaptCardTitle}>⚡ Séance adaptée</Text>
              <Text style={styles.adaptCardText}>{adaptInfo.text}</Text>
              <View style={styles.adaptActions}>
                <Pressable onPress={undoAdapt} hitSlop={8}>
                  <Text style={styles.adaptUndo}>↩ Annuler l'adaptation</Text>
                </Pressable>
                <Pressable onPress={() => setAdaptFull(false)} hitSlop={8}>
                  <Text style={styles.adaptHide}>Masquer</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.adaptMini}>
              <Pressable onPress={undoAdapt} hitSlop={8}>
                <Text style={styles.adaptUndo}>↩ Annuler l'adaptation</Text>
              </Pressable>
              <Pressable onPress={() => setAdaptFull(true)} hitSlop={8}>
                <Text style={styles.adaptHide}>Détails</Text>
              </Pressable>
            </View>
          ))}

        {savedToday && savedHiddenId !== savedToday.id && (
          <View style={styles.savedMini}>
            <Text style={styles.savedMiniText} numberOfLines={2}>
              ✓ Séance enregistrée · {savedToday.durationMin} min · effort {savedToday.rpe}/10 · ≈ {fmtNum(savedToday.kcal)} kcal
            </Text>
            <Pressable onPress={finishWorkout} hitSlop={8} style={styles.savedMiniBtnBox}>
              <Text style={styles.savedMiniBtn}>Effort</Text>
            </Pressable>
            <Pressable onPress={() => setSavedHiddenId(savedToday.id)} hitSlop={12}>
              <Text style={styles.savedMiniX}>✕</Text>
            </Pressable>
          </View>
        )}

        {allDone && !savedToday && (
          <Pressable style={styles.finishDayBtn} onPress={finishWorkout}>
            <Text style={styles.finishDayTitle}>Séance terminée ✓</Text>
            <Text style={styles.finishDaySub}>Enregistrer ma séance ›</Text>
          </Pressable>
        )}

        <FlatList
          data={day.items}
          numColumns={2}
          columnWrapperStyle={{ gap: 10 }}
          keyExtractor={(it, i) => it.ex.id + i}
          renderItem={({ item, index }) => {
            const logs = history[item.ex.id] ?? [];
            const todayLog = logFor(logs, today, dayIdx);
            const doneToday = !!todayLog && isLogDone(todayLog);
            const lastLog = logs[logs.length - 1];
            const lastSet = lastLog ? lastLog.sets[lastLog.sets.length - 1] : undefined;
            const note = (notes[item.ex.id] ?? '').trim();
            const thumb = listThumbFor(item.ex);
            return (
              <Pressable
                style={[styles.hexTile, doneToday && styles.exRowDone]}
                onPress={() => pick(item)}
              >
                <View style={styles.hexTop}>
                  <View style={styles.hexPill}>
                    <Text style={styles.hexPillText}>
                      {item.cardio ? 'Cardio' : `${item.sets} séries`}
                    </Text>
                  </View>
                  {doneToday ? (
                    <View style={styles.checkCircle}><Text style={styles.checkText}>✓</Text></View>
                  ) : todayLog && !item.cardio ? (
                    <View style={styles.progressPill}>
                      <Text style={styles.progressPillText}>{todayLog.sets.length}/{item.sets}</Text>
                    </View>
                  ) : null}
                </View>
                {!!thumb && <Image source={{ uri: thumb }} style={styles.hexImg} resizeMode="cover" />}
                <Text style={styles.hexName} numberOfLines={3}>{index + 1} - {item.ex.name}</Text>
                <View style={styles.hexStats}>
                  <View style={styles.hexStat}>
                    <Text style={styles.hexStatLabel}>{item.cardio ? 'Durée' : 'Reps'}</Text>
                    <Text style={styles.hexStatVal}>{repsText(item.reps)}</Text>
                  </View>
                  {!item.cardio && (
                    <View style={styles.hexStat}>
                      <Text style={styles.hexStatLabel}>Récup.</Text>
                      <Text style={styles.hexStatVal}>{formatTime(item.rest ?? 90)}</Text>
                    </View>
                  )}
                </View>
                {lastSet && !item.cardio && (
                  <Text style={styles.exLast}>Dernier : {lastSet.weight} lb × {lastSet.reps}</Text>
                )}
                {note !== '' && <Text style={styles.exNote} numberOfLines={1}>📝 {note}</Text>}
                {!curProgId && (
                  <Pressable onPress={() => openEdit(index, item)} hitSlop={8} style={styles.editPill}>
                    <Text style={styles.editPillText}>✎ Modifier</Text>
                  </Pressable>
                )}
              </Pressable>
            );
          }}
          ListFooterComponent={
            <View style={{ paddingTop: 6 }}>
              {!curProgId && (
                <>
                  <Pressable style={styles.outline} onPress={() => openPicker('add', 'day')}>
                    <Text style={styles.outlineText}>+ Ajouter un exercice</Text>
                  </Pressable>
                  <Pressable style={styles.outline} onPress={() => openPicker('addCardio', 'day')}>
                    <Text style={styles.outlineText}>+ Ajouter du cardio</Text>
                  </Pressable>
                </>
              )}
            </View>
          }
        />
      </Screen>
    );
  }
  // ---------- Écran de fin de séance (effort perçu) ----------
  if (screen === 'finish' && plan[dayIdx]) {
    const day = plan[dayIdx];
    const preview = computeWorkout(dayIdx, rpe, '');
    const existingW = workouts.find((w) => w.date === todayStr() && w.dayIdx === dayIdx);
    return (
      <Screen scroll>
        <Pressable onPress={() => setScreen('day')}>
          <Text style={styles.back}>‹ Retour</Text>
        </Pressable>
        <Text style={styles.title}>{existingW ? 'Modifier ta séance' : 'Bravo, séance terminée !'}</Text>
        <Text style={styles.sub}>{day.name}</Text>

        {preview && (
          <View style={styles.tileGrid}>
            <Tile label="Durée" value={`${existingW ? existingW.durationMin : preview.durationMin} min`} />
            <Tile label="Séries" value={String(preview.totalSets)} />
            <Tile label="Répétitions" value={fmtNum(preview.totalReps)} />
            <Tile label="Poids total soulevé" value={`${fmtNum(preview.volumeLb)} lb`} />
          </View>
        )}

        <Text style={styles.sectionTitle}>Ton effort</Text>
        <Text style={styles.sub}>Comment était ta séance ? 1 = très facile, 10 = effort maximal.</Text>
        <View style={styles.rpeRow}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
            <Pressable
              key={n}
              onPress={() => setRpe(n)}
              style={[styles.rpePill, rpe === n && styles.rpePillOn]}
            >
              <Text style={[styles.rpeText, rpe === n && styles.rpeTextOn]}>{n}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.rpeLabel}>
          {rpe}/10 · {RPE_LABELS[rpe]}
        </Text>

        <TextInput
          style={[styles.inputFull, { minHeight: 70, textAlignVertical: 'top', marginTop: 14 }]}
          value={finishNote}
          onChangeText={setFinishNote}
          multiline
          placeholder="Note sur la séance (optionnel)"
          placeholderTextColor={C.muted}
        />

        <Pressable style={[styles.button, { marginTop: 16 }]} onPress={saveWorkout}>
          <Text style={styles.buttonText}>{existingW ? 'Mettre à jour la séance' : 'Enregistrer la séance'}</Text>
        </Pressable>
      </Screen>
    );
  }

  // ---------- Calendrier des séances ----------
  if (screen === 'calendar') {
    const byDate: Record<string, Workout[]> = {};
    for (const w of workouts) {
      if (!byDate[w.date]) byDate[w.date] = [];
      byDate[w.date].push(w);
    }
    const cells = monthGrid(calMonth.y, calMonth.m);
    const monthPrefix = `${calMonth.y}-${String(calMonth.m + 1).padStart(2, '0')}`;
    const monthWorkouts = workouts.filter((w) => w.date.startsWith(monthPrefix));
    const monthVolume = monthWorkouts.reduce((a, w) => a + w.volumeLb, 0);
    const selList = byDate[calSel] ?? [];
    const todayKey = todayStr();
    const changeMonth = (delta: number) =>
      setCalMonth(({ y, m }) => {
        const d = new Date(y, m + delta, 1);
        return { y: d.getFullYear(), m: d.getMonth() };
      });

    return (
      <Screen scroll>
        <Pressable onPress={() => setScreen('program')}>
          <Text style={styles.back}>‹ Accueil</Text>
        </Pressable>
        <Text style={styles.title}>Calendrier</Text>

        <View style={styles.calHeader}>
          <Pressable onPress={() => changeMonth(-1)} hitSlop={12}>
            <Text style={styles.calArrow}>‹</Text>
          </Pressable>
          <Text style={styles.calMonth}>
            {MONTHS_FR[calMonth.m]} {calMonth.y}
          </Text>
          <Pressable onPress={() => changeMonth(1)} hitSlop={12}>
            <Text style={styles.calArrow}>›</Text>
          </Pressable>
        </View>
        <Text style={styles.sub}>
          {monthWorkouts.length} séance(s) ce mois-ci · {fmtNum(monthVolume)} lb soulevées
        </Text>

        <View style={styles.calGrid}>
          {WEEKDAYS_FR.map((d, i) => (
            <Text key={'h' + i} style={styles.calWeekday}>{d}</Text>
          ))}
          {cells.map((dateStr, i) => {
            if (!dateStr) return <View key={'e' + i} style={styles.calCell} />;
            const has = !!byDate[dateStr];
            const sel = dateStr === calSel;
            const isToday = dateStr === todayKey;
            return (
              <Pressable
                key={dateStr}
                style={[styles.calCell, sel && styles.calCellSel, isToday && !sel && styles.calCellToday]}
                onPress={() => setCalSel(dateStr)}
              >
                <Text style={[styles.calDayText, sel && styles.calDayTextSel]}>
                  {parseInt(dateStr.slice(8, 10), 10)}
                </Text>
                <View style={[styles.calDot, has && styles.calDotOn, sel && has && styles.calDotSel]} />
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.sectionTitle}>{prettyLong(calSel)}</Text>
        {selList.length === 0 && (
          <Text style={styles.sub}>Aucune séance enregistrée ce jour-là.</Text>
        )}
        {selList.map((w) => (
          <WorkoutCard key={w.id} w={w} />
        ))}
      </Screen>
    );
  }

  // ---------- Messagerie ----------
  if (screen === 'chat') {
    const hm = (d: string) => { const x = new Date(d); return String(x.getHours()).padStart(2, '0') + ':' + String(x.getMinutes()).padStart(2, '0'); };
    const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
    let lastDay = '';
    return (
      <Screen>
        <Pressable onPress={() => { setScreen('program'); chatCountUnread(); }}>
          <Text style={styles.back}>‹ Accueil</Text>
        </Pressable>
        <Text style={styles.title}>Mon coach</Text>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={Platform.OS === 'ios' ? 10 : 0}>
          <ScrollView
            ref={chatScroll} style={{ flex: 1 }} keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => chatScroll.current?.scrollToEnd({ animated: false })}
          >
            {chatInfo !== '' && <Text style={[styles.sub, { marginBottom: 8 }]}>{chatInfo}</Text>}
            {chatMsgs.length === 0 && chatInfo === '' && <Text style={styles.sub}>Aucun message pour l’instant. Écris le premier.</Text>}
            {chatMsgs.map((m) => {
              const dk = new Date(m.created_at).toDateString();
              const sep = dk !== lastDay ? (lastDay = dk, new Date(m.created_at).getDate() + ' ' + MOIS[new Date(m.created_at).getMonth()]) : '';
              const mine = m.sender === 'client';
              return (
                <View key={m.id}>
                  {sep !== '' && (
                    <View style={{ alignSelf: 'center', backgroundColor: '#3a3f4b', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 3, marginVertical: 8 }}>
                      <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>{sep}</Text>
                    </View>
                  )}
                  <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '78%', backgroundColor: mine ? C.accent : C.card2, borderRadius: 18, paddingHorizontal: 13, paddingVertical: 8, marginBottom: 6 }}>
                    <Text style={{ color: mine ? '#fff' : C.text, fontSize: 16 }}>{m.body}</Text>
                    <Text style={{ color: mine ? 'rgba(255,255,255,.75)' : C.muted, fontSize: 11, alignSelf: 'flex-end', marginTop: 2 }}>{hm(m.created_at)}</Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>
          <View style={{ flexDirection: 'row', gap: 8, paddingTop: 8, alignItems: 'flex-end' }}>
            <TextInput
              style={[styles.inputFull, { flex: 1, maxHeight: 110 }]}
              placeholder="Entre un message ici" placeholderTextColor={C.muted}
              multiline value={chatText} onChangeText={setChatText}
            />
            <Pressable style={[styles.button, { paddingHorizontal: 16, marginBottom: 0 }]} onPress={chatSend}>
              <Text style={styles.buttonText}>Envoyer</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Screen>
    );
  }

  // ---------- Portail ----------
  if (screen === 'portal') {
    return (
      <Screen scroll>
        {!welcome && (
          <Pressable onPress={() => setScreen(plan.length > 0 ? 'program' : 'profile')}>
            <Text style={styles.back}>‹ Accueil</Text>
          </Pressable>
        )}
        <Text style={styles.title}>{welcome ? 'Bienvenue sur LeGym' : 'Portail LeGym'}</Text>
        <Text style={styles.sub}>
          {welcome
            ? 'Connecte-toi avec le courriel et le mot de passe donnés par ton entraîneur: ton programme arrive tout seul.'
            : 'Ton programme créé dans le portail arrive ici, et tes séances terminées repartent vers le portail.'}
        </Text>
        {!pLogged ? (
          <View>
            <TextInput
              style={[styles.inputFull, { marginBottom: 10 }]}
              placeholder="Courriel" placeholderTextColor={C.muted}
              autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
              value={pEmail} onChangeText={setPEmail}
            />
            <TextInput
              style={[styles.inputFull, { marginBottom: 14 }]}
              placeholder="Mot de passe" placeholderTextColor={C.muted}
              secureTextEntry autoCapitalize="none" value={pPass} onChangeText={setPPass}
            />
            <Pressable style={styles.button} onPress={portalLogin} disabled={pBusy}>
              {pBusy ? <ActivityIndicator color={C.onAccent} /> : <Text style={styles.buttonText}>Me connecter</Text>}
            </Pressable>
          </View>
        ) : (
          <View>
            <Text style={styles.sub}>Connecté : {pEmail}</Text>
            <Pressable style={[styles.button, { marginBottom: 12 }]} onPress={portalPullAll} disabled={pBusy}>
              {pBusy ? <ActivityIndicator color={C.onAccent} /> : <Text style={styles.buttonText}>⬇ Récupérer mon programme + ma nutrition</Text>}
            </Pressable>
            <Pressable style={[styles.moreBtn]} onPress={portalPushAll} disabled={pBusy}>
              <Text style={styles.moreBtnText}>⬆ Envoyer toutes mes séances au portail</Text>
            </Pressable>
            <Pressable style={[styles.moreBtn]} onPress={portalLogout}>
              <Text style={styles.moreBtnText}>Me déconnecter</Text>
            </Pressable>
          </View>
        )}
        {pMsg !== '' && <Text style={[styles.sub, { marginTop: 12 }]}>{pMsg}</Text>}
        {welcome && (
          <Pressable style={[styles.moreBtn, { marginTop: 18 }]} onPress={welcomeSkip}>
            <Text style={styles.moreBtnText}>Je n’ai pas de compte: créer mon programme avec l’IA</Text>
          </Pressable>
        )}
      </Screen>
    );
  }

  // ---------- Plan de nutrition ----------
  if (screen === 'nutrition') {
    const t = nutriTargets();
    const totals = nPlan
      ? nPlan.meals.reduce(
          (a, m) => {
            for (const x of m.items) {
              a.kcal += x.kcal;
              a.p += x.p;
              a.c += x.c;
              a.f += x.f;
            }
            return a;
          },
          { kcal: 0, p: 0, c: 0, f: 0 }
        )
      : null;

    return (
      <Screen scroll>
        <Pressable onPress={() => setScreen('program')}>
          <Text style={styles.back}>‹ Accueil</Text>
        </Pressable>
        <Text style={styles.title}>Plan de nutrition</Text>
        <Text style={styles.sub}>
          Objectif : {goal} (modifiable dans ton profil). Ce sont des estimations.
        </Text>
        <Pressable style={[styles.moreBtn, { marginBottom: 14 }]} onPress={portalPullNutrition}>
          <Text style={styles.moreBtnText}>🍎 Récupérer le plan de nutrition du portail</Text>
        </Pressable>

        <Text style={styles.label}>Sexe</Text>
        <View style={[styles.chips, { marginBottom: 16 }]}>
          {(['H', 'F'] as const).map((s) => (
            <Pressable
              key={s}
              onPress={() => setNSex(s)}
              style={[styles.chip, nSex === s && styles.chipOn]}
            >
              <Text style={[styles.chipText, nSex === s && styles.chipTextOn]}>
                {s === 'H' ? 'Homme' : 'Femme'}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.nRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Âge</Text>
            <TextInput
              style={styles.nInput}
              value={nAge}
              onChangeText={setNAge}
              keyboardType="number-pad"
              placeholder="30"
              placeholderTextColor={C.muted}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Taille (cm)</Text>
            <TextInput
              style={styles.nInput}
              value={nHeight}
              onChangeText={setNHeight}
              keyboardType="decimal-pad"
              placeholder="175"
              placeholderTextColor={C.muted}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Poids (lb)</Text>
            <TextInput
              style={styles.nInput}
              value={nWeight}
              onChangeText={setNWeight}
              keyboardType="decimal-pad"
              placeholder="175"
              placeholderTextColor={C.muted}
            />
          </View>
        </View>

        <Text style={styles.label}>Niveau d'activité</Text>
        <View style={[styles.chips, { marginBottom: 6 }]}>
          {ACTIVITY.map((a, i) => (
            <Pressable
              key={a.label}
              onPress={() => setNActivity(i)}
              style={[styles.chip, nActivity === i && styles.chipOn]}
            >
              <Text style={[styles.chipText, nActivity === i && styles.chipTextOn]}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={[styles.hint, { marginBottom: 16 }]}>{ACTIVITY[nActivity].desc}</Text>

        {t ? (
          <View style={styles.targetCard}>
            <Text style={styles.targetKcal}>{fmtNum(t.kcal)} kcal</Text>
            <Text style={styles.targetKcalLabel}>cible par jour</Text>
            <View style={styles.targetRow}>
              <View style={styles.targetItem}>
                <Text style={styles.targetItemVal}>{t.protein} g</Text>
                <Text style={styles.targetItemLabel}>Protéines</Text>
              </View>
              <View style={styles.targetItem}>
                <Text style={styles.targetItemVal}>{t.carbs} g</Text>
                <Text style={styles.targetItemLabel}>Glucides</Text>
              </View>
              <View style={styles.targetItem}>
                <Text style={styles.targetItemVal}>{t.fat} g</Text>
                <Text style={styles.targetItemLabel}>Lipides</Text>
              </View>
              <View style={styles.targetItem}>
                <Text style={styles.targetItemVal}>{t.waterL} L</Text>
                <Text style={styles.targetItemLabel}>Eau</Text>
              </View>
            </View>
            <Text style={styles.hint}>
              Métabolisme de base ≈ {fmtNum(t.bmr)} kcal · dépense totale ≈ {fmtNum(t.tdee)} kcal. {t.note}
            </Text>
          </View>
        ) : (
          <Text style={styles.sub}>Remplis l'âge, la taille et le poids pour calculer tes cibles.</Text>
        )}

        {t && (
          <>
            <Text style={styles.sectionTitle}>Mes repas</Text>
            <Text style={styles.label}>Nombre de repas</Text>
            <View style={[styles.chips, { marginBottom: 14 }]}>
              {[3, 4, 5].map((n) => (
                <Pressable
                  key={n}
                  onPress={() => setNMeals(n)}
                  style={[styles.chip, nMeals === n && styles.chipOn]}
                >
                  <Text style={[styles.chipText, nMeals === n && styles.chipTextOn]}>{n} repas</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              style={[styles.inputFull, { marginBottom: 14 }]}
              value={nPrefs}
              onChangeText={setNPrefs}
              placeholder="Allergies, aliments à éviter, préférences (optionnel)"
              placeholderTextColor={C.muted}
            />
            {nError !== '' && <Text style={styles.error}>{nError}</Text>}
            <Pressable
              style={[styles.button, nBusy && { opacity: 0.5 }]}
              onPress={generateMeals}
              disabled={nBusy}
            >
              {nBusy ? (
                <ActivityIndicator color={C.onAccent} />
              ) : (
                <Text style={styles.buttonText}>
                  {nPlan ? 'Générer un autre plan de repas' : 'Générer mes repas avec l\'IA'}
                </Text>
              )}
            </Pressable>
          </>
        )}

        {nPlan &&
          nPlan.meals.map((m, mi) => {
            const mk = m.items.reduce((a, x) => a + x.kcal, 0);
            const mp = m.items.reduce((a, x) => a + x.p, 0);
            const mc = m.items.reduce((a, x) => a + x.c, 0);
            const mf = m.items.reduce((a, x) => a + x.f, 0);
            return (
              <View key={m.name + mi} style={styles.mealCard}>
                <View style={styles.mealHead}>
                  <Text style={styles.mealName}>{m.name}</Text>
                  <Text style={styles.mealTime}>{m.time}</Text>
                </View>
                {m.items.map((x, xi) => (
                  <View key={x.food + xi} style={styles.mealItem}>
                    <Text style={styles.mealFood}>
                      {x.food} <Text style={styles.mealQty}>· {x.qty}</Text>
                    </Text>
                    <Text style={styles.mealKcal}>{Math.round(x.kcal)} kcal</Text>
                  </View>
                ))}
                <Text style={styles.mealMacros}>
                  {Math.round(mk)} kcal · P {Math.round(mp)} g · G {Math.round(mc)} g · L {Math.round(mf)} g
                </Text>
              </View>
            );
          })}

        {nPlan && totals && (
          <View style={styles.panel}>
            <Text style={styles.wSub}>Total de la journée</Text>
            <Text style={styles.mealMacros}>
              {Math.round(totals.kcal)} kcal · P {Math.round(totals.p)} g · G {Math.round(totals.c)} g · L {Math.round(totals.f)} g
            </Text>
            {t && (
              <Text style={styles.hint}>
                Cible : {fmtNum(t.kcal)} kcal · P {t.protein} g · G {t.carbs} g · L {t.fat} g
              </Text>
            )}
            {nPlan.tips.map((tp, i) => (
              <Text key={i} style={styles.mealTip}>• {tp}</Text>
            ))}
          </View>
        )}

        <Text style={styles.disclaimer}>
          Estimation générale (formule de Mifflin-St Jeor) : elle ne remplace pas l'avis d'un médecin ou d'un nutritionniste. Si tu as une condition médicale, des allergies sévères ou un trouble de l'alimentation, consulte un professionnel.
        </Text>
      </Screen>
    );
  }

  if (screen === 'mynutris') {
    type NDay = { name: string; meals: { name: string; kcal: number; foods: string[] }[] };
    type NEntry = { key: string; name: string; tag: string; days: NDay[]; choose?: () => void; del?: () => void };
    const mealsOf = (mp: MealPlan): NDay => ({ name: '', meals: mp.meals.map((m) => ({ name: m.name, kcal: Math.round(m.items.reduce((a, x) => a + x.kcal, 0)), foods: m.items.map((x) => x.food + ' ' + x.qty) })) });
    const entries: NEntry[] = [];
    if (nPlan) entries.push({ key: 'cur', name: (nPlan.tips?.[0] ?? '').replace(/^Plan du portail : /, '') || 'Mon plan de nutrition', tag: '✅ En cours', days: [mealsOf(nPlan)] });
    localNutris.filter((x) => x.id !== curLocalNId).forEach((x) => entries.push({ key: x.id, name: x.name, tag: 'Créé dans l’app', days: [mealsOf(x.plan)], choose: () => applyLocalNutri(x), del: () => delLocalNutri(x.id) }));
    portalNutris.filter((x: any) => x.id !== curNutriId).forEach((x: any) => entries.push({
      key: x.id, name: String(x.name), tag: 'Du portail',
      days: (x.data?.days ?? []).map((d: any, i: number) => ({
        name: String(d.name || 'Journée ' + (i + 1)),
        meals: (d.meals ?? []).map((m: any) => ({
          name: String(m.name || 'Repas'),
          kcal: Math.round((m.items ?? []).reduce((a: number, it: any) => a + (Number(it.qty) || 0) / 100 * (Number(it.cal) || 0), 0)),
          foods: (m.items ?? []).map((it: any) => String(it.name || 'Aliment') + ' ' + Math.round(Number(it.qty) || 0) + ' g'),
        })),
      })),
      choose: () => nutriPick(x),
    }));
    return (
      <Screen scroll>
        <Pressable onPress={() => setScreen('program')}>
          <Text style={styles.back}>‹ Accueil</Text>
        </Pressable>
        <Text style={styles.title}>Mes plans de nutrition</Text>
        <Text style={styles.sub}>Touche un plan pour le voir, puis choisis-le comme plan en cours.</Text>
        <Pressable style={styles.homeCard} onPress={() => setScreen('nutrition')}>
          <Text style={styles.homeCardMeta}>🍎 Ouvrir mon plan en cours</Text>
        </Pressable>
        <Pressable style={styles.homeCard} onPress={refreshNutris}>
          <Text style={styles.homeCardMeta}>↻ Actualiser depuis le portail</Text>
        </Pressable>
        {!!nutrisMsg && <Text style={styles.sub}>{nutrisMsg}</Text>}
        {entries.map((e) => {
          const open = openNutri === e.key;
          return (
            <View key={e.key} style={styles.homeCard}>
              <Pressable onPress={() => setOpenNutri(open ? '' : e.key)}>
                <Text style={styles.homeCardTitle} numberOfLines={open ? 4 : 2}>{open ? '▼ ' : '▶ '}{e.name}</Text>
                <Text style={styles.homeCardMeta}>🍎 {e.days.length > 1 ? e.days.length + ' journées · ' : ''}{e.days[0]?.meals.length ?? 0} repas  ·  {e.tag}</Text>
              </Pressable>
              {open && (
                <View style={{ marginTop: 10 }}>
                  {e.days.map((d, di) => (
                    <View key={di} style={{ marginBottom: 8 }}>
                      {!!d.name && <Text style={styles.homeCardTitle}>{d.name}</Text>}
                      {d.meals.map((m, mi) => (
                        <View key={mi} style={{ marginBottom: 6 }}>
                          <Text style={styles.homeCardMeta}>{m.name} · {m.kcal} kcal</Text>
                          <Text style={[styles.homeCardMeta, { opacity: 0.7 }]}>{m.foods.join(' · ')}</Text>
                        </View>
                      ))}
                    </View>
                  ))}
                  {e.choose && (
                    <Pressable style={styles.homeCard} onPress={() => Alert.alert('Choisir ce plan ?', `« ${e.name} » deviendra ton plan de nutrition en cours.`, [
                      { text: 'Annuler', style: 'cancel' },
                      { text: 'Choisir', onPress: () => e.choose && e.choose() },
                    ])}>
                      <Text style={styles.homeCardTitle}>▶ Choisir comme plan en cours</Text>
                    </Pressable>
                  )}
                  {e.del && (
                    <Pressable style={styles.homeCard} onPress={() => Alert.alert('Supprimer ?', `« ${e.name} » sera retiré de ta liste. Cette action est définitive.`, [
                      { text: 'Annuler', style: 'cancel' },
                      { text: 'Supprimer', style: 'destructive', onPress: () => e.del && e.del() },
                    ])}>
                      <Text style={styles.homeCardTitle}>🗑 Supprimer de ma liste</Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          );
        })}
        {entries.length === 0 && <Text style={styles.sub}>Aucun plan pour l’instant.</Text>}
      </Screen>
    );
  }

  if (screen === 'myprogs') {
    type PEntry = { key: string; name: string; cur: boolean; tag: string; days: { name: string; ex: string[] }[]; choose?: () => void; del?: () => void };
    const entries: PEntry[] = [];
    if (plan.length > 0) entries.push({ key: 'cur', name: progName || 'Mon programme', cur: true, tag: '✅ En cours', days: plan.map((d) => ({ name: d.name, ex: d.items.map((i) => i.ex.name) })) });
    localProgs.filter((x) => x.id !== curLocalId).forEach((x) => entries.push({ key: x.id, name: x.name, cur: false, tag: 'Créé dans l’app', days: x.plan.map((d) => ({ name: d.name, ex: d.items.map((i) => i.ex.name) })), choose: () => applyLocalProg(x), del: () => delLocalProg(x.id) }));
    portalProgs.filter((x: any) => x.id !== curProgId).forEach((x: any) => entries.push({ key: x.id, name: String(x.name), cur: false, tag: 'Du portail', days: (x.data?.days ?? []).map((d: any, i: number) => ({ name: String(d.name || 'Jour ' + (i + 1)), ex: (d.exercises ?? []).map((e: any) => String(e.name || 'Exercice')) })), choose: () => portalApply(x, x.profile_id ?? '') }));
    return (
      <Screen scroll>
        <Pressable onPress={() => setScreen('program')}>
          <Text style={styles.back}>‹ Accueil</Text>
        </Pressable>
        <Text style={styles.title}>Mes programmes</Text>
        <Text style={styles.sub}>Touche un programme pour le voir, puis choisis-le pour ton entraînement.</Text>
        <Pressable style={styles.homeCard} onPress={refreshProgs}>
          <Text style={styles.homeCardMeta}>↻ Actualiser depuis le portail</Text>
        </Pressable>
        {!!progsMsg && <Text style={styles.sub}>{progsMsg}</Text>}
        {entries.map((e) => {
          const open = openProg === e.key;
          return (
            <View key={e.key} style={styles.homeCard}>
              <Pressable onPress={() => setOpenProg(open ? '' : e.key)}>
                <Text style={styles.homeCardTitle} numberOfLines={open ? 4 : 2}>{open ? '▼ ' : '▶ '}{e.name}</Text>
                <Text style={styles.homeCardMeta}>🗓 {e.days.length} journée{e.days.length > 1 ? 's' : ''}  ·  {e.tag}</Text>
              </Pressable>
              {open && (
                <View style={{ marginTop: 10 }}>
                  {e.days.map((d, i) => (
                    <View key={i} style={{ marginBottom: 8 }}>
                      <Text style={styles.homeCardMeta}>{d.name} · {d.ex.length} exercice{d.ex.length > 1 ? 's' : ''}</Text>
                      <Text style={[styles.homeCardMeta, { opacity: 0.7 }]}>{d.ex.join(' · ')}</Text>
                    </View>
                  ))}
                  {e.choose && (
                    <Pressable style={styles.homeCard} onPress={() => Alert.alert('Choisir ce programme ?', `« ${e.name} » deviendra ta prochaine séance en haut. Ton historique reste.`, [
                      { text: 'Annuler', style: 'cancel' },
                      { text: 'Choisir', onPress: () => e.choose && e.choose() },
                    ])}>
                      <Text style={styles.homeCardTitle}>▶ Choisir pour mon entraînement</Text>
                    </Pressable>
                  )}
                  {e.del && (
                    <Pressable style={styles.homeCard} onPress={() => Alert.alert('Supprimer ?', `« ${e.name} » sera retiré de ta liste. Cette action est définitive.`, [
                      { text: 'Annuler', style: 'cancel' },
                      { text: 'Supprimer', style: 'destructive', onPress: () => e.del && e.del() },
                    ])}>
                      <Text style={styles.homeCardTitle}>🗑 Supprimer de ma liste</Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          );
        })}
        {entries.length === 0 && <Text style={styles.sub}>Aucun programme pour l’instant.</Text>}
      </Screen>
    );
  }

  if (screen === 'program' || screen === 'menu') {
    const today = todayStr();
    const weekDates = new Set<string>();
    for (const w of workouts) if (isThisWeek(w.date)) weekDates.add(w.date + '#' + w.dayIdx);
    let weekSets = 0;
    for (const exId of Object.keys(history)) {
      for (const log of history[exId] ?? []) {
        if (isThisWeek(log.date)) {
          weekSets += log.sets.length;
        }
      }
    }

    const targetDays = plan.length || parseInt(days, 10) || 3;
    const weekPct = Math.min(100, Math.round((weekDates.size / targetDays) * 100));
    const safeNext = plan[nextIdx] ? nextIdx : 0;
    const nextDay = plan[safeNext];
    const nextStarted =
      !!nextDay && nextDay.items.some((it) => { const l = todayLogOf(it.ex.id, safeNext); return !!l && (l.sets.length > 0 || isLogDone(l)); });
    const nextAllDone =
      !!nextDay && nextDay.items.length > 0 && nextDay.items.every((it) => isDoneToday(it.ex.id, safeNext));
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'Bonjour !' : hour < 18 ? 'Bon après-midi !' : 'Bonsoir !';

    // Tout le reste de l'app, en gros boutons faciles à toucher
    const tiles: { icon: string; label: string; sub: string; onPress: () => void; busy?: boolean }[] = [
      { icon: '📅', label: 'Calendrier', sub: 'Mes séances faites', onPress: () => setScreen('calendar') },
      { icon: '🍎', label: 'Nutrition', sub: 'Mon plan pour manger', onPress: () => setScreen('nutrition') },
      { icon: '📊', label: 'Mes progrès', sub: 'Statistiques et records', onPress: () => setScreen('stats') },
      {
        icon: '✍️', label: 'Mon programme', sub: 'Changer mes exercices',
        onPress: () => { setDayIdx(safeNext); setScreen('builder'); },
      },
      {
        icon: '🧠', label: 'Coach IA', sub: coachBusy ? 'Analyse en cours…' : 'Ajuster mon programme',
        onPress: tuneProgramWithAI, busy: coachBusy,
      },
      { icon: '👤', label: 'Refaire mon programme', sub: 'Nouvelle séance avec l’IA', onPress: () => setScreen('profile') },
      { icon: '💬', label: 'Messagerie', sub: chatUnread ? chatUnread + ' nouveau(x) message(s)' : 'Écrire à mon coach', onPress: () => setScreen('chat') },
      { icon: '🌐', label: 'Portail', sub: pLogged ? 'Connecté · récupérer mon programme' : 'Me connecter au portail', onPress: () => setScreen('portal') },
    ];

    if (screen === 'menu') {
      return (
        <Screen scroll>
          <Pressable onPress={() => setScreen('program')}>
            <Text style={styles.back}>‹ Accueil</Text>
          </Pressable>
          <Text style={styles.title}>Menu</Text>
          <View style={styles.bigGrid}>
            {tiles.map((tile) => (
              <Pressable
                key={tile.label}
                style={[styles.bigTile, tile.busy && { opacity: 0.6 }]}
                onPress={tile.onPress}
                disabled={tile.busy}
              >
                <View style={styles.bigTileChip}>
                  {tile.busy ? (
                    <ActivityIndicator color={C.accentText} />
                  ) : (
                    <Text style={styles.bigTileIcon}>{tile.icon}</Text>
                  )}
                  {tile.label === 'Messagerie' && chatUnread > 0 && (
                    <View style={styles.bigTileDot}><Text style={styles.bigTileDotText}>{chatUnread}</Text></View>
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.bigTileLabel} numberOfLines={1}>{tile.label}</Text>
                  <Text style={styles.bigTileSub} numberOfLines={2}>{tile.sub}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </Screen>
      );
    }

    return (
      <Screen scroll>
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <Image source={LOGO} style={styles.miniLogo} resizeMode="cover" />
            <View>
              <Text style={styles.brand}>LE GYM</Text>
              <Text style={styles.brandSub}>Ma thérapie · par Gilles</Text>
            </View>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={styles.hello}>{hello}</Text>
          <Pressable
            onPress={() => setScreen('menu')}
            hitSlop={8}
            style={{ backgroundColor: C.accent, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 18 }}
          >
            <Text style={{ color: C.onAccent, fontSize: 16, fontWeight: '900' }}>☰ Menu</Text>
          </Pressable>
        </View>
        <Text style={styles.helloSub}>Prêt pour ton entraînement ?</Text>

        <Text style={styles.sectionTitle}>Mes activités</Text>
        <View style={styles.weekStrip}>
          {(() => {
            const names = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
            const now = new Date();
            const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
            const allDates = new Set<string>();
            for (const w of workouts) allDates.add(w.date);
            return names.map((nm, i) => {
              const d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
              const ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
              const isToday = ds === today;
              return (
                <View key={nm} style={styles.weekDayCol}>
                  <Text style={styles.weekDayName}>{nm}</Text>
                  <View style={[styles.weekDayNum, isToday && styles.weekDayNumOn]}>
                    <Text style={[styles.weekDayNumText, isToday && { color: C.onAccent }]}>{d.getDate()}</Text>
                  </View>
                  <View style={[styles.weekDot, allDates.has(ds) && styles.weekDotOn]} />
                </View>
              );
            });
          })()}
        </View>

        {nextDay && (
          <Pressable
            style={styles.heroCard}
            onPress={() => {
              setDayIdx(safeNext);
              setScreen('day');
            }}
          >
            <View style={styles.heroBadge}>
              <Text style={styles.heroBadgeText}>TA PROCHAINE SÉANCE</Text>
            </View>
            <Text style={styles.heroTitle}>{nextDay.name}</Text>
            <Text style={styles.heroSub}>
              {nextAllDone
                ? 'Tous les exercices sont faits : enregistre ta séance'
                : nextStarted ? `${nextDay.items.length} exercices · Reprends où tu étais`
                : `${nextDay.items.length} exercices · Prêt à t'entraîner`}
            </Text>
            <View style={styles.heroCta}>
              <Text style={styles.heroCtaText}>
                {nextAllDone ? '✓ Enregistrer la séance' : nextStarted ? '▶ Continuer la séance' : '▶ Commencer la séance'}
              </Text>
            </View>
          </Pressable>
        )}

        <View style={styles.weekCard}>
          <View style={styles.weekTop}>
            <Text style={styles.weekHeadline}>
              {weekDates.size} séance{weekDates.size > 1 ? 's' : ''} sur {targetDays} cette semaine
            </Text>
            <Text style={styles.weekPct}>{weekPct}%</Text>
          </View>
          <View style={styles.bigBarTrack}>
            <View style={[styles.bigBarFill, { width: `${weekPct}%` }]} />
          </View>
          <View style={styles.weekSubRow}>
            <Text style={styles.weekStat}>{weekSets} séries réalisées</Text>
            <Text style={styles.weekStat}>{goal}</Text>
          </View>
        </View>

        {!!coachNote && (
          <View style={styles.coachCard}>
            <View style={styles.coachHeader}>
              <Text style={styles.coachTitle}>🧠 Message du coach IA</Text>
            </View>
            <Text style={styles.coachDesc}>{coachNote}</Text>
          </View>
        )}

        <View style={styles.secRow}>
          <Text style={styles.sectionTitleRow}>Mes programmes</Text>
          <Pressable onPress={() => setScreen('myprogs')} hitSlop={8}>
            <Text style={styles.seeAll}>Voir tous</Text>
          </Pressable>
        </View>
        {plan.length > 0 && (
          <Pressable style={styles.homeCard} onPress={() => { setDayIdx(safeNext); setScreen('day'); }}>
            <Text style={styles.homeCardTitle} numberOfLines={2}>{progName || 'Mon programme'}</Text>
            <Text style={styles.homeCardMeta}>🗓 {plan.length} journée{plan.length > 1 ? 's' : ''}   🏃 Exercice  ·  ✅ En cours</Text>
          </Pressable>
        )}
        {localProgs.filter((x) => x.id !== curLocalId).map((x) => (
          <Pressable key={x.id} style={styles.homeCard} onPress={() => {
            Alert.alert('Charger ce programme ?', `« ${x.name} » (${x.plan.length} journée${x.plan.length > 1 ? 's' : ''}) deviendra ta prochaine séance en haut.`, [
              { text: 'Annuler', style: 'cancel' },
              { text: 'Charger', onPress: () => applyLocalProg(x) },
            ]);
          }}>
            <Text style={styles.homeCardTitle} numberOfLines={2}>{x.name}</Text>
            <Text style={styles.homeCardMeta}>🗓 {x.plan.length} journée{x.plan.length > 1 ? 's' : ''}   🏃 Exercice  ·  Toucher pour charger</Text>
          </Pressable>
        ))}
        {portalProgs.filter((x: any) => x.id !== curProgId).map((x: any) => (
          <Pressable key={x.id} style={styles.homeCard} onPress={() => {
            const n = (x?.data?.days ?? []).length;
            Alert.alert('Charger ce programme ?', `« ${x.name} » (${n} journée${n > 1 ? 's' : ''}) deviendra ta prochaine séance en haut. Ton historique reste.`, [
              { text: 'Annuler', style: 'cancel' },
              { text: 'Charger', onPress: () => portalApply(x, x.profile_id ?? '') },
            ]);
          }}>
            <Text style={styles.homeCardTitle} numberOfLines={2}>{x.name}</Text>
            <Text style={styles.homeCardMeta}>🗓 {(x?.data?.days ?? []).length} journée{(x?.data?.days ?? []).length > 1 ? 's' : ''}   🏃 Exercice  ·  Toucher pour charger</Text>
          </Pressable>
        ))}

        <View style={styles.secRow}>
          <Text style={styles.sectionTitleRow}>Mes plans de nutrition</Text>
          <Pressable onPress={() => setScreen('mynutris')} hitSlop={8}>
            <Text style={styles.seeAll}>Voir tous</Text>
          </Pressable>
        </View>
        <Pressable style={styles.homeCard} onPress={() => setScreen('nutrition')}>
          <Text style={styles.homeCardTitle} numberOfLines={2}>
            {nPlan ? (nPlan.tips?.[0] ?? '').replace(/^Plan du portail : /, '') || 'Mon plan de nutrition' : 'Aucun plan pour l\u2019instant'}
          </Text>
          <Text style={styles.homeCardMeta}>
            {nPlan ? `🍎 ${nPlan.meals.length} repas   Nutrition  ·  ✅ En cours` : '🍎 Ouvre la nutrition pour en créer un'}
          </Text>
        </Pressable>
        {localNutris.filter((x) => x.id !== curLocalNId).map((x) => (
          <Pressable key={x.id} style={styles.homeCard} onPress={() => {
            Alert.alert('Charger ce plan ?', `« ${x.name} » deviendra ton plan de nutrition en cours.`, [
              { text: 'Annuler', style: 'cancel' },
              { text: 'Charger', onPress: () => applyLocalNutri(x) },
            ]);
          }}>
            <Text style={styles.homeCardTitle} numberOfLines={2}>{x.name}</Text>
            <Text style={styles.homeCardMeta}>🍎 {x.plan.meals.length} repas   Nutrition  ·  Toucher pour charger</Text>
          </Pressable>
        ))}
        {portalNutris.filter((x: any) => x.id !== curNutriId).map((x: any) => (
          <Pressable key={x.id} style={styles.homeCard} onPress={() => {
            const n = (x?.data?.days ?? []).length;
            Alert.alert('Charger ce plan ?', `« ${x.name} » deviendra ton plan de nutrition en cours.`, [
              { text: 'Annuler', style: 'cancel' },
              { text: 'Charger', onPress: () => nutriPick(x) },
            ]);
          }}>
            <Text style={styles.homeCardTitle} numberOfLines={2}>{x.name}</Text>
            <Text style={styles.homeCardMeta}>🍎 {(x?.data?.days ?? []).length} journée{(x?.data?.days ?? []).length > 1 ? 's' : ''}   Nutrition  ·  Toucher pour charger</Text>
          </Pressable>
        ))}

        <Text style={styles.sectionTitle}>Mes séances</Text>
        {plan.map((item, index) => {
          const doneToday = item.items.some((it) => !!logFor(history[it.ex.id], today, index));
          return (
            <Pressable
              key={item.name + index}
              style={[styles.dayCard, index === safeNext && styles.dayCardActive]}
              onPress={() => { setDayIdx(index); setScreen('day'); }}
            >
              <View style={styles.dayNumBox}>
                <Text style={styles.dayNumText}>{index + 1}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.dayName}>{item.name}</Text>
                <Text style={styles.dayMeta}>
                  {item.items.length} exercices {doneToday ? '· ✓ Actif aujourd’hui' : ''}
                </Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          );
        })}


      </Screen>
    );
  }

  return (
    <Screen scroll mark={false}>
      {plan.length > 0 && (
        <Pressable onPress={() => setScreen('program')}>
          <Text style={styles.back}>‹ Accueil</Text>
        </Pressable>
      )}
      <Image source={LOGO} style={styles.heroLogo} resizeMode="contain" />
      <Text style={styles.title}>Ton profil</Text>
      <Text style={[styles.sub, { marginBottom: 26 }]}>
        Réponds à 5 questions, LeGym bâtit ton programme personnalisé.
      </Text>

      <Dropdown label="Objectif" options={GOALS} value={goal} onChange={setGoal} />
      <Choice label="Jours par semaine" options={DAYS} value={days} onChange={setDays} />
      <Choice label="Matériel" options={GEAR} value={gear} onChange={setGear} />
      <Choice label="Niveau" options={LEVELS} value={level} onChange={setLevel} />
      <Choice
        label="Durée de la séance"
        options={TIMES.map((x) => x.label)}
        value={TIMES.find((x) => x.min === minutes)?.label ?? '1 h'}
        onChange={(v) => setMinutes(TIMES.find((x) => x.label === v)?.min ?? 60)}
      />

      {error !== '' && <Text style={styles.error}>{error}</Text>}

      {plan.length > 0 && (
        <Pressable style={styles.keepBtn} onPress={() => setScreen('program')}>
          <Text style={styles.keepBtnText}>↩ Garder mon programme actuel</Text>
          <Text style={styles.keepBtnSub}>Retourner sans rien régénérer</Text>
        </Pressable>
      )}

      <Pressable
        style={[styles.button, (busy || loading) && { opacity: 0.5 }]}
        onPress={confirmGenerate}
        disabled={busy || loading}
      >
        {busy || loading ? (
          <ActivityIndicator color={C.onAccent} />
        ) : (
          <Text style={styles.buttonText}>Générer mon programme</Text>
        )}
      </Pressable>
      <Pressable style={styles.outline} onPress={startManualPlan}>
        <Text style={styles.outlineText}>✍️ Créer mon programme moi-même</Text>
      </Pressable>
    </Screen>
  );
}
export default function Index() {
  return (
    <ErrorBoundary>
      <AppMain />
    </ErrorBoundary>
  );
}

// Textes plus gros partout: rien sous 14, le reste agrandi d'environ 2 points (lisible sans lunettes)
function bigText<T extends Record<string, any>>(s: T): T {
  const out: any = {};
  for (const k of Object.keys(s)) {
    const st: any = { ...(s as any)[k] };
    if (typeof st.fontSize === 'number') {
      const old: number = st.fontSize;
      const nu = old <= 11 ? 14 : old <= 13 ? 15 : old + 2;
      st.fontSize = nu;
      if (typeof st.lineHeight === 'number') st.lineHeight = Math.round((st.lineHeight * nu) / old);
    }
    out[k] = st;
  }
  return out as T;
}

const styles = StyleSheet.create(bigText({
  root: { flex: 1, backgroundColor: C.bg },
  watermark: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    width: '100%', height: '100%', opacity: BG_OPACITY,
  },
  content: { flexGrow: 1, padding: 20, paddingTop: 56, paddingBottom: 44 },
  heroLogo: {
    width: 210, height: 210, alignSelf: 'center', borderRadius: 28, marginBottom: 16,
    borderWidth: 1, borderColor: 'rgba(47, 111, 168, 0.55)',
  },

  topBar: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: 14,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  miniLogo: { width: 46, height: 46, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(47, 111, 168, 0.55)' },
  brand: { color: C.silver, fontSize: 17, fontWeight: '900', letterSpacing: 3 },
  brandSub: { color: C.flame, fontSize: 12, fontWeight: '700' },

  statsPill: {
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.accent,
    paddingVertical: 7, paddingHorizontal: 13, borderRadius: 20,
  },
  statsPillText: { color: C.accentText, fontSize: 13, fontWeight: '700' },
  statsLink: { color: C.accentText, fontSize: 16, fontWeight: '700' },

  back: {
    color: C.accentText, fontSize: 17, fontWeight: '700', marginBottom: 12, alignSelf: 'flex-start',
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line, paddingVertical: 11,
    paddingHorizontal: 18, borderRadius: 14, overflow: 'hidden',
  },
  title: { color: C.text, fontSize: 28, fontWeight: '900', letterSpacing: -0.3, marginBottom: 6 },
  sectionTitle: {
    color: C.text, fontSize: 18, fontWeight: '800', marginTop: 10, marginBottom: 12,
    borderLeftWidth: 3, borderLeftColor: C.accent, paddingLeft: 10,
  },
  sub: { color: C.muted, fontSize: 14, marginBottom: 14 },

  weekCard: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    padding: 16, borderRadius: 18, marginBottom: 14,
  },
  weekTop: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10,
  },
  weekHeadline: { color: C.text, fontSize: 15, fontWeight: '700' },
  weekPct: { color: C.flame, fontSize: 15, fontWeight: '800' },
  weekSubRow: {
    flexDirection: 'row', justifyContent: 'space-between', marginTop: 10,
  },
  weekStat: { color: C.muted, fontSize: 13 },

  heroCard: {
    backgroundColor: C.card2, borderWidth: 1.5, borderColor: C.accent,
    padding: 18, borderRadius: 20, marginBottom: 14,
    shadowColor: C.accent, shadowOpacity: 0.4, shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 }, elevation: 6,
  },
  heroBadge: {
    alignSelf: 'flex-start', backgroundColor: C.accent,
    paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, marginBottom: 10,
  },
  heroBadgeText: { color: C.onAccent, fontSize: 11, fontWeight: '900', letterSpacing: 1 },
  heroTitle: { color: C.text, fontSize: 24, fontWeight: '800', marginBottom: 4 },
  heroSub: { color: C.muted, fontSize: 14, marginBottom: 14 },
  heroCta: {
    backgroundColor: C.accentDim, borderWidth: 1, borderColor: C.accent,
    paddingVertical: 19, borderRadius: 14, alignItems: 'center',
  },
  heroCtaText: { color: C.onAccent, fontSize: 18, fontWeight: '900' },

  coachCard: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    padding: 15, borderRadius: 18, marginBottom: 14,
  },
  coachHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8,
  },
  coachTitle: { color: C.text, fontSize: 16, fontWeight: '800' },
  coachBtn: {
    backgroundColor: C.accent, paddingVertical: 6, paddingHorizontal: 14, borderRadius: 12,
  },
  coachBtnText: { color: C.onAccent, fontSize: 13, fontWeight: '800' },
  coachDesc: { color: C.muted, fontSize: 13, lineHeight: 19 },

  dayHeaderRow: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 4,
  },
  adaptBtn: {
    backgroundColor: C.accentDim, borderWidth: 1, borderColor: C.accent,
    paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, marginTop: 4,
  },
  adaptBtnText: { color: C.accentText, fontSize: 13, fontWeight: '800' },
  presetCard: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    padding: 15, borderRadius: 14, marginBottom: 10,
  },
  presetText: { color: C.text, fontSize: 15, fontWeight: '600' },

  dayTab: {
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    paddingVertical: 12, paddingHorizontal: 20, borderRadius: 24,
  },
  dayTabOn: { backgroundColor: C.accent, borderColor: C.accent },
  dayTabText: { color: C.muted, fontSize: 14, fontWeight: '700' },
  dayTabTextOn: { color: C.onAccent, fontWeight: '800' },

  dayCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    paddingVertical: 10, paddingHorizontal: 12, borderRadius: 14, marginBottom: 6, borderLeftWidth: 4,
  },
  dayCardActive: { borderColor: C.accent, borderLeftColor: C.accent },
  dayNumBox: {
    width: 38, height: 38, borderRadius: 11, backgroundColor: C.card2,
    borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center',
  },
  dayNumText: { color: C.flame, fontSize: 16, fontWeight: '800' },
  dayName: { color: C.text, fontSize: 16, fontWeight: '700', marginBottom: 2 },
  dayMeta: { color: C.muted, fontSize: 13 },
  chevron: { color: C.accentText, fontSize: 28, fontWeight: '300' },

  exRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    paddingVertical: 8, paddingHorizontal: 10, borderRadius: 14, marginBottom: 6,
  },
  exRowDone: { borderColor: 'rgba(46, 204, 113, 0.55)' },
  weekStrip: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: C.card, borderRadius: 22, paddingVertical: 12, paddingHorizontal: 6, marginBottom: 16, borderWidth: 1, borderColor: C.line },
  weekDayCol: { alignItems: 'center', flex: 1 },
  weekDayName: { color: C.muted, fontSize: 12, marginBottom: 6 },
  weekDayNum: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  weekDayNumOn: { backgroundColor: C.accent },
  weekDayNumText: { color: C.text, fontSize: 18, fontWeight: '800' },
  weekDot: { width: 7, height: 7, borderRadius: 4, marginTop: 6, backgroundColor: 'transparent' },
  weekDotOn: { backgroundColor: C.flame },
  secRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, marginBottom: 10 },
  sectionTitleRow: { color: C.text, fontSize: 22, fontWeight: '800' },
  seeAll: { color: C.accentText, fontSize: 15, fontWeight: '800' },
  homeCard: { backgroundColor: C.card, borderRadius: 22, padding: 18, marginBottom: 14, borderWidth: 1, borderColor: C.line },
  homeCardTitle: { color: C.text, fontSize: 19, fontWeight: '800', marginBottom: 8 },
  homeCardMeta: { color: C.muted, fontSize: 14, fontWeight: '600' },
  hexTile: { flex: 1, backgroundColor: C.card, borderRadius: 22, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: C.line },
  hexTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  hexPill: { borderWidth: 2, borderColor: C.accent, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 4 },
  hexPillText: { color: C.text, fontWeight: '800', fontSize: 13 },
  hexImg: { width: '100%', height: 96, borderRadius: 10, backgroundColor: C.card2, marginBottom: 8 },
  hexName: { color: C.text, fontSize: 15, fontWeight: '800', marginBottom: 8 },
  hexStats: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: 6 },
  hexStat: { alignItems: 'center' },
  hexStatLabel: { color: C.muted, fontSize: 12 },
  hexStatVal: { color: C.flame, fontSize: 18, fontWeight: '800' },
  thumb: { width: 46, height: 46, borderRadius: 10, backgroundColor: C.card2 },
  exName: { color: C.text, fontSize: 15, fontWeight: '700', marginBottom: 1 },
  exMeta: { color: C.muted, fontSize: 12 },
  exLast: { color: C.flame, fontSize: 12, fontWeight: '600', marginTop: 3 },
  checkCircle: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: C.ok,
    alignItems: 'center', justifyContent: 'center',
  },
  checkText: { color: C.bg, fontSize: 18, fontWeight: '900' },
  finishDayBtn: {
    backgroundColor: C.ok, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16,
    alignItems: 'center', marginBottom: 14,
  },
  finishDayTitle: { color: C.bg, fontSize: 18, fontWeight: '900' },
  finishDaySub: { color: C.bg, fontSize: 14, fontWeight: '700', marginTop: 2 },
  editBtn: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: C.card2,
    borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center',
  },
  editIcon: { color: C.accentText, fontSize: 18 },

  metaStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  metaPill: {
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10,
  },
  metaPillText: { color: C.text, fontSize: 12, fontWeight: '700' },

  visualWrap: { marginBottom: 12 },
  photoBox: { position: 'relative', marginBottom: 8 },
  photo: { width: '100%', height: 178, borderRadius: 16, backgroundColor: C.card },
  animBadge: {
    position: 'absolute', bottom: 10, right: 10,
    backgroundColor: 'rgba(10, 10, 12, 0.85)', borderWidth: 1, borderColor: C.accent,
    paddingVertical: 4, paddingHorizontal: 10, borderRadius: 12,
  },
  animBadgeText: { color: C.flame, fontSize: 12, fontWeight: '700' },

  lastBox: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    padding: 12, borderRadius: 14, marginBottom: 10,
  },
  lastTitle: { color: C.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginBottom: 4 },
  lastPerf: { color: C.text, fontSize: 15, fontWeight: '700' },

  tip: {
    backgroundColor: C.accentDim, borderWidth: 1, borderColor: C.accent,
    padding: 12, borderRadius: 14, marginBottom: 12,
  },
  tipText: { color: C.flame, fontSize: 14, fontWeight: '700' },

  timerBox: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: C.card2, borderWidth: 1.5, borderColor: C.accent,
    padding: 12, borderRadius: 16, marginBottom: 12,
  },
  timerLabel: { color: C.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.5 },
  timerValue: { color: C.flame, fontSize: 28, fontWeight: '900' },
  timerBtns: { flexDirection: 'row', gap: 8 },
  timerBtn: {
    borderWidth: 1, borderColor: C.accent, borderRadius: 10,
    paddingVertical: 13, paddingHorizontal: 14,
  },
  timerBtnText: { color: C.accentText, fontSize: 13, fontWeight: '700' },

  logPanel: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    padding: 14, borderRadius: 18, marginBottom: 14,
  },
  logHeaderRow: {
    flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8, paddingHorizontal: 4,
  },
  logColHead: { color: C.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1 },

  row: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  input: {
    flex: 1, color: C.text, fontSize: 20, fontWeight: '800', textAlign: 'center',
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    padding: 13, borderRadius: 14,
  },
  inputFull: {
    color: C.text, fontSize: 17, backgroundColor: C.card,
    borderWidth: 1, borderColor: C.line, padding: 14, borderRadius: 14,
  },

  button: {
    backgroundColor: C.accent, padding: 20, borderRadius: 16,
    alignItems: 'center', marginBottom: 14,
    shadowColor: C.accent, shadowOpacity: 0.45, shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 }, elevation: 6,
  },
  buttonBonus: {
    backgroundColor: C.card2, borderWidth: 1.5, borderColor: C.accent,
  },
  buttonText: { color: C.onAccent, fontSize: 17, fontWeight: '800', letterSpacing: 0.3 },
  outline: {
    borderWidth: 1.5, borderColor: C.accent, padding: 19, borderRadius: 16,
    alignItems: 'center', marginTop: 8, marginBottom: 10,
  },
  outlineText: { color: C.accentText, fontSize: 16, fontWeight: '700' },
  dangerText: {
    color: C.red, fontSize: 16, fontWeight: '600', textAlign: 'center', padding: 14,
  },

  setCard: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    padding: 13, borderRadius: 16, marginBottom: 8,
  },
  setTop: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10,
  },
  setNumRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  setBubble: {
    width: 26, height: 26, borderRadius: 13, backgroundColor: C.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  setBubbleBonus: {
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.accent,
  },
  setBubbleText: { color: C.onAccent, fontSize: 13, fontWeight: '900' },
  setLabel: { color: C.muted, fontSize: 15, fontWeight: '600' },
  chipText: { color: C.text, fontSize: 15, fontWeight: '500' },
  chipTextOn: { color: C.onAccent, fontWeight: '700' },
  error: { color: C.red, fontSize: 15, marginBottom: 12 },
  label: { color: C.text, fontSize: 16, fontWeight: '700', marginBottom: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    paddingVertical: 15, paddingHorizontal: 20, borderRadius: 26,
  },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },

  kpiRow: { flexDirection: 'row', gap: 10, marginBottom: 18 },
  kpiCard: {
    flex: 1, backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    borderRadius: 16, paddingVertical: 14, alignItems: 'center',
  },
  kpiNum: { color: C.flame, fontSize: 26, fontWeight: '900' },
  kpiLabel: { color: C.muted, fontSize: 12, fontWeight: '600', marginTop: 2 },
  panel: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    borderRadius: 18, padding: 16, marginBottom: 14,
  },
  barHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  barMuscle: { color: C.text, fontSize: 14, fontWeight: '700' },
  barCount: { color: C.muted, fontSize: 13 },
  barTrack: { height: 8, borderRadius: 4, backgroundColor: C.card2, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4, backgroundColor: C.accent },
  prCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    padding: 14, borderRadius: 16, marginBottom: 8,
  },
  prBadge: {
    backgroundColor: C.accentDim, borderWidth: 1, borderColor: C.accent,
    borderRadius: 12, paddingVertical: 6, paddingHorizontal: 10, alignItems: 'center',
  },
  prBadgeLabel: { color: C.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  prBadgeVal: { color: C.flame, fontSize: 16, fontWeight: '900' },

  setValue: { color: C.text, fontSize: 16, fontWeight: '800' },
  effortRow: { flexDirection: 'row', gap: 8 },
  effortPill: {
    flex: 1, alignItems: 'center', paddingVertical: 14, borderRadius: 12,
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
  },
  effortPillOn: { backgroundColor: C.accentDim, borderColor: C.accent },
  effortText: { color: C.muted, fontSize: 14, fontWeight: '600' },
  effortTextOn: { color: C.accentText, fontWeight: '800' },
  noteBox: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    borderRadius: 14, padding: 12, marginBottom: 12,
  },
  noteTitle: { color: C.muted, fontSize: 12, fontWeight: '800', letterSpacing: 1, marginBottom: 6 },
  noteInput: { color: C.text, fontSize: 16, minHeight: 40, padding: 0, textAlignVertical: 'top' },
  exNote: { color: C.flame, fontSize: 13, fontWeight: '600', marginTop: 3 },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  progressPill: {
    backgroundColor: C.accentDim, borderWidth: 1, borderColor: C.accent,
    borderRadius: 12, paddingVertical: 4, paddingHorizontal: 8,
  },
  progressPillText: { color: C.flame, fontSize: 12, fontWeight: '800' },
  setX: { color: C.muted, fontSize: 18 },
  dayTitle: { color: C.text, fontSize: 22, fontWeight: '900', lineHeight: 28, marginBottom: 4 },
  exMuscle: { color: C.muted, fontSize: 12, marginTop: 1 },
  adaptCard: {
    backgroundColor: C.accentDim, borderWidth: 1, borderColor: C.accent,
    borderRadius: 14, padding: 14, marginBottom: 12,
  },
  adaptCardTitle: { color: C.flame, fontSize: 14, fontWeight: '800', marginBottom: 4 },
  adaptCardText: { color: C.text, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  adaptUndo: { color: C.accentText, fontSize: 14, fontWeight: '800' },
  hint: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 4 },
  noImgBox: {
    height: 128, borderRadius: 14, backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    alignItems: 'center', justifyContent: 'center', marginBottom: 0, paddingHorizontal: 6,
  },
  noImgIcon: { fontSize: 40, marginBottom: 0 },
  noImgText: { color: C.muted, fontSize: 1, height: 0, opacity: 0 },
  videoBtn: {
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.accent,
    paddingVertical: 17, borderRadius: 14, alignItems: 'center', marginBottom: 12,
  },
  videoBtnText: { color: C.accentText, fontSize: 15, fontWeight: '800' },
  voicePill: {
    alignSelf: 'flex-start', backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    paddingVertical: 7, paddingHorizontal: 12, borderRadius: 16, marginBottom: 12,
  },
  voicePillText: { color: C.muted, fontSize: 13, fontWeight: '600' },

  quickRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  quickBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingVertical: 12,
  },
  quickIcon: { fontSize: 18 },
  quickText: { color: C.text, fontSize: 14, fontWeight: '700' },

  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 },
  tile: {
    width: '48%', backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    borderRadius: 14, paddingVertical: 12, paddingHorizontal: 12,
  },
  tileValue: { color: C.flame, fontSize: 20, fontWeight: '900' },
  tileLabel: { color: C.muted, fontSize: 12, fontWeight: '600', marginTop: 2 },

  rpeRow: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  rpePill: {
    flex: 1, alignItems: 'center', paddingVertical: 16, borderRadius: 12,
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
  },
  rpePillOn: { backgroundColor: C.accent, borderColor: C.accent },
  rpeText: { color: C.muted, fontSize: 15, fontWeight: '700' },
  rpeTextOn: { color: C.onAccent, fontWeight: '900' },
  rpeLabel: { color: C.flame, fontSize: 15, fontWeight: '800', marginBottom: 4 },

  calHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4,
  },
  calArrow: { color: C.accentText, fontSize: 34, fontWeight: '300', paddingHorizontal: 12 },
  calMonth: { color: C.text, fontSize: 20, fontWeight: '800', textTransform: 'capitalize' },
  calGrid: {
    flexDirection: 'row', flexWrap: 'wrap', backgroundColor: C.card, borderWidth: 1,
    borderColor: C.line, borderRadius: 16, paddingVertical: 8, paddingHorizontal: 4, marginBottom: 14,
  },
  calWeekday: {
    width: '14.2857%', textAlign: 'center', color: C.muted, fontSize: 12,
    fontWeight: '800', paddingVertical: 6,
  },
  calCell: { width: '14.2857%', alignItems: 'center', paddingVertical: 7, borderRadius: 10 },
  calCellSel: { backgroundColor: C.accent },
  calCellToday: { borderWidth: 1, borderColor: C.accentText },
  calDayText: { color: C.text, fontSize: 15, fontWeight: '600' },
  calDayTextSel: { color: C.onAccent, fontWeight: '900' },
  calDot: { width: 6, height: 6, borderRadius: 3, marginTop: 4, backgroundColor: 'transparent' },
  calDotOn: { backgroundColor: C.flame },
  calDotSel: { backgroundColor: C.onAccent },

  wTitle: { color: C.text, fontSize: 17, fontWeight: '800', marginBottom: 2 },
  wSub: { color: C.text, fontSize: 14, fontWeight: '800', marginTop: 6, marginBottom: 8 },
  wEntry: {
    paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line,
  },
  wEntryName: { color: C.text, fontSize: 14, fontWeight: '700' },
  wEntrySets: { color: C.muted, fontSize: 13, marginTop: 2 },
  wNote: { color: C.flame, fontSize: 13, marginTop: 8 },

  nRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  nInput: {
    color: C.text, fontSize: 17, backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12,
  },
  targetCard: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.accent, borderRadius: 18,
    padding: 16, marginBottom: 14,
  },
  targetKcal: { color: C.flame, fontSize: 32, fontWeight: '900' },
  targetKcalLabel: { color: C.muted, fontSize: 13, marginBottom: 12 },
  targetRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  targetItem: {
    flex: 1, backgroundColor: C.card2, borderRadius: 12, paddingVertical: 10, alignItems: 'center',
  },
  targetItemVal: { color: C.text, fontSize: 16, fontWeight: '800' },
  targetItemLabel: { color: C.muted, fontSize: 11, marginTop: 2 },
  mealCard: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 16,
    padding: 14, marginTop: 12,
  },
  mealHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  mealName: { color: C.text, fontSize: 16, fontWeight: '800' },
  mealTime: { color: C.flame, fontSize: 13, fontWeight: '700' },
  mealItem: {
    flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 6,
    borderTopWidth: 1, borderTopColor: C.line,
  },
  mealFood: { color: C.text, fontSize: 14, flex: 1 },
  mealQty: { color: C.muted },
  mealKcal: { color: C.muted, fontSize: 13 },
  mealMacros: { color: C.flame, fontSize: 13, fontWeight: '700', marginTop: 8 },
  mealTip: { color: C.text, fontSize: 13, lineHeight: 19, marginTop: 6 },
  disclaimer: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 18 },
  savedCard: {
    backgroundColor: 'rgba(46, 204, 113, 0.12)', borderWidth: 1, borderColor: C.ok,
    borderRadius: 14, padding: 14, marginBottom: 12,
  },
  savedTitle: { color: C.ok, fontSize: 16, fontWeight: '900', marginBottom: 2 },
  savedText: { color: C.text, fontSize: 14, marginBottom: 10 },
  savedBtns: { flexDirection: 'row', gap: 8 },
  savedBtn: {
    flex: 1, backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    borderRadius: 12, paddingVertical: 15, alignItems: 'center',
  },
  savedBtnText: { color: C.text, fontSize: 13, fontWeight: '700' },
  stepper: {
    flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: C.card,
    borderWidth: 1, borderColor: C.line, borderRadius: 14, overflow: 'hidden',
  },
  stepBtn: {
    width: 58, height: 64, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card2,
  },
  stepBtnText: { color: C.accentText, fontSize: 26, fontWeight: '800', lineHeight: 30 },
  stepInput: {
    flex: 1, textAlign: 'center', color: C.text, fontSize: 20, fontWeight: '800',
    paddingVertical: 12, paddingHorizontal: 2,
  },
  crashText: { color: C.muted, fontSize: 12, lineHeight: 17, marginBottom: 10 },
  mediaRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  mediaBtn: {
    flex: 1, backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    borderRadius: 14, paddingVertical: 15, alignItems: 'center',
  },
  mediaBtnText: { color: C.text, fontSize: 13, fontWeight: '700' },
  mediaRemove: { color: C.muted, fontSize: 13, textAlign: 'center', marginBottom: 10 },
  linkBox: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 14,
    padding: 12, marginBottom: 12,
  },
  linkInput: {
    color: C.text, fontSize: 15, backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, marginBottom: 10,
  },
  linkBtns: { flexDirection: 'row', gap: 8 },
  linkBtn: {
    flex: 1, backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    borderRadius: 12, paddingVertical: 15, alignItems: 'center',
  },
  linkBtnText: { color: C.text, fontSize: 14, fontWeight: '700' },
  playBadge: {
    position: 'absolute', bottom: 10, right: 10, backgroundColor: 'rgba(0, 0, 0, 0.75)',
    borderRadius: 12, paddingVertical: 6, paddingHorizontal: 10,
  },
  playBadgeText: { color: C.onAccent, fontSize: 12, fontWeight: '800' },
  bRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card,
    borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 12, marginBottom: 8,
  },
  bBtns: { flexDirection: 'row', gap: 6 },
  miniBtn: {
    width: 42, height: 42, borderRadius: 10, backgroundColor: C.card2,
    borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center',
  },
  miniBtnText: { color: C.muted, fontSize: 14, fontWeight: '800' },
  logSerieRow: { marginBottom: 12 },
  logSerieText: { color: C.text, fontSize: 22, fontWeight: '900' },
  logLabelsRow: { flexDirection: 'row', gap: 12, marginBottom: 6 },
  divider: { height: 1, backgroundColor: C.line, marginVertical: 10 },
  infoRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 7,
  },
  infoLabel: { color: C.text, fontSize: 17, fontWeight: '700' },
  infoValue: { color: C.flame, fontSize: 18, fontWeight: '900' },
  infoPill: {
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line, borderRadius: 12,
    paddingVertical: 6, paddingHorizontal: 16,
  },
  infoPillText: { color: C.text, fontSize: 18, fontWeight: '800' },
  vhRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  histRow: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line },
  histHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  histDate: { color: C.text, fontSize: 14, fontWeight: '800' },
  histVol: { color: C.muted, fontSize: 12 },
  histSets: { color: C.flame, fontSize: 14, fontWeight: '700' },
  adaptActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  adaptHide: { color: C.muted, fontSize: 13, fontWeight: '700' },
  adaptMini: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: 10, paddingHorizontal: 2,
  },
  keepBtn: {
    backgroundColor: 'rgba(46, 204, 113, 0.12)', borderWidth: 1, borderColor: C.ok,
    borderRadius: 14, padding: 14, alignItems: 'center', marginBottom: 14,
  },
  keepBtnText: { color: C.ok, fontSize: 17, fontWeight: '900' },
  keepBtnSub: { color: C.muted, fontSize: 12, marginTop: 2 },

  // --- Version simple: accueil, gros boutons ---
  hello: { color: C.text, fontSize: 28, fontWeight: '900', marginTop: 2 },
  helloSub: { color: C.muted, fontSize: 16, marginBottom: 16 },
  bigBarTrack: { height: 16, borderRadius: 8, backgroundColor: C.card2, overflow: 'hidden' },
  bigBarFill: { height: 16, borderRadius: 8, backgroundColor: C.accent },
  bigGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  bigTile: {
    width: '100%', minHeight: 60, backgroundColor: 'rgba(189, 211, 236, 0.95)', borderWidth: 1, borderColor: C.line,
    borderRadius: 16, paddingVertical: 10, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  bigTileChip: {
    width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentDim, alignItems: 'center', justifyContent: 'center',
  },
  bigTileIcon: { fontSize: 20 },
  bigTileDot: {
    position: 'absolute', top: -5, right: -5, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.red,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
  },
  bigTileDotText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  bigTileLabel: { color: C.text, fontSize: 14.5, fontWeight: '800' },
  bigTileSub: { color: C.muted, fontSize: 11.5, marginTop: 1 },

  // --- journée ---
  adaptBigBtn: {
    backgroundColor: C.accentDim, borderWidth: 1.5, borderColor: C.accent, borderRadius: 16,
    paddingVertical: 17, paddingHorizontal: 14, alignItems: 'center', marginTop: 6, marginBottom: 14,
  },
  adaptBigText: { color: C.accentText, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  editPill: {
    alignSelf: 'flex-start', backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
    paddingVertical: 9, paddingHorizontal: 14, borderRadius: 12, marginTop: 9,
  },
  editPillText: { color: C.accentText, fontSize: 14, fontWeight: '800' },

  // --- exercice ---
  goalBox: {
    backgroundColor: C.card2, borderRadius: 14, paddingVertical: 6, paddingHorizontal: 14, marginBottom: 16,
  },
  stepLabel: { color: C.text, fontSize: 16, fontWeight: '800', marginBottom: 8, marginTop: 4 },
  stepperBig: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: C.card,
    borderWidth: 1.5, borderColor: C.line, borderRadius: 16, overflow: 'hidden', marginBottom: 10,
  },
  stepBtnBig: {
    width: 80, height: 74, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card2,
  },
  stepInputBig: {
    flex: 1, height: 74, textAlign: 'center', color: C.text, fontSize: 34, fontWeight: '900',
    paddingVertical: 0, paddingHorizontal: 4,
  },
  moreBtn: {
    borderWidth: 1, borderColor: C.line, backgroundColor: C.card, borderRadius: 14,
    paddingVertical: 16, paddingHorizontal: 14, alignItems: 'center', marginBottom: 12,
  },
  moreBtnText: { color: C.muted, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  // --- exercice compact (tout visible sans défiler) ---
  exoHead: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  backSmall: {
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line, paddingVertical: 9,
    paddingHorizontal: 14, borderRadius: 12,
  },
  backSmallText: { color: C.accentText, fontSize: 14, fontWeight: '800' },
  exoTitle: { flex: 1, color: C.text, fontSize: 18, fontWeight: '900' },
  exoTop: { flexDirection: 'row', gap: 12, marginBottom: 10 },
  exoLeft: { width: 132, height: 128, borderRadius: 14, overflow: 'hidden', backgroundColor: C.card },
  exoRight: { flex: 1, justifyContent: 'space-between' },
  exoGoal: { color: C.flame, fontSize: 18, fontWeight: '900' },
  exoSmall: { color: C.muted, fontSize: 12, fontWeight: '600' },
  exoVideoBtn: {
    backgroundColor: C.card2, borderWidth: 1.5, borderColor: C.accent, borderRadius: 12,
    paddingVertical: 11, alignItems: 'center', marginTop: 4,
  },
  exoVideoText: { color: C.accentText, fontSize: 14, fontWeight: '800' },
  exoLast: { backgroundColor: C.card, borderRadius: 12, padding: 10, marginBottom: 8 },
  exoLastText: { color: C.text, fontSize: 13, fontWeight: '600' },
  exoTip: { backgroundColor: C.accentDim, borderRadius: 12, padding: 10, marginBottom: 8 },
  exoTipText: { color: C.accentText, fontSize: 13, fontWeight: '700' },
  exoTimer: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: C.card2, borderWidth: 1.5, borderColor: C.accent, padding: 10, borderRadius: 14, marginBottom: 8,
  },
  exoLog: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line, padding: 12, borderRadius: 16, marginBottom: 10,
  },
  exoSerie: { color: C.text, fontSize: 18, fontWeight: '900', marginBottom: 8 },
  exoSteppers: { flexDirection: 'row', gap: 10 },
  exoCol: { flex: 1 },
  exoColLabel: { color: C.muted, fontSize: 13, fontWeight: '700', marginBottom: 4 },
  stepperC: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: C.card,
    borderWidth: 1.5, borderColor: C.line, borderRadius: 14, overflow: 'hidden',
  },
  stepBtnC: { width: 40, height: 58, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card2 },
  stepInputC: {
    flex: 1, height: 58, textAlign: 'center', color: C.text, fontSize: 20, fontWeight: '900',
    paddingVertical: 0, paddingHorizontal: 0, minWidth: 0,
  },
  exoSetRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card,
    borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 10, marginBottom: 6,
  },
  exoSetValue: { color: C.text, fontSize: 14, fontWeight: '800', minWidth: 84 },
  exoEffort: { flex: 1, flexDirection: 'row', gap: 4 },
  exoEffortPill: {
    flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 10,
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
  },
  exoEffortText: { color: C.muted, fontSize: 12, fontWeight: '700' },
  exoInfoRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  exoInfoPill: { backgroundColor: C.card2, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 10 },
  exoInfoText: { color: C.text, fontSize: 14, fontWeight: '800' },
  exoNote: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12,
    paddingVertical: 11, paddingHorizontal: 12, color: C.text, fontSize: 14, marginBottom: 8,
  },
  exoChips: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  exoChipIcon: { fontSize: 20, color: C.accentText, fontWeight: '900' },
  exoChip: {
    flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 12,
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
  },
  exoChipOn: { borderColor: C.accent, backgroundColor: C.accentDim },
  exoChipText: { color: C.text, fontSize: 11, fontWeight: '800', marginTop: 2 },
  navBar: {
    flexDirection: 'row', backgroundColor: C.card, borderTopWidth: 1, borderTopColor: C.line,
    paddingTop: 8, paddingBottom: 22, paddingHorizontal: 6,
  },
  navItem: { flex: 1, alignItems: 'center', paddingVertical: 4, borderRadius: 12 },
  navItemOn: { backgroundColor: C.accentDim },
  navIcon: { fontSize: 22 },
  navLabel: { color: C.muted, fontSize: 11, fontWeight: '900', marginTop: 2 },
  navLabelOn: { color: C.accentText },
  extraBtn: {
    borderWidth: 1.5, borderColor: C.accent, borderStyle: 'dashed', borderRadius: 16,
    paddingVertical: 16, alignItems: 'center', marginBottom: 10,
  },
  extraBtnText: { color: C.accentText, fontSize: 16, fontWeight: '800' },
  pickOpenBtn: {
    backgroundColor: C.card2, borderWidth: 1.5, borderColor: C.accent, borderRadius: 14,
    paddingVertical: 15, paddingHorizontal: 12, alignItems: 'center', marginBottom: 10,
  },
  pickOpenText: { color: C.accentText, fontSize: 14, fontWeight: '800', textAlign: 'center' },
  pickRow: {
    flexDirection: 'row', gap: 10, backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
    borderRadius: 14, padding: 10, marginBottom: 8,
  },
  pickThumb: { width: 104, height: 70, borderRadius: 8, backgroundColor: C.card2 },
  pickTitle: { color: C.text, fontSize: 13, fontWeight: '700' },
  pickCh: { color: C.muted, fontSize: 11, marginTop: 2 },
  pickBtns: { flexDirection: 'row', gap: 8, marginTop: 8 },
  pickView: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 10, backgroundColor: C.card2, borderWidth: 1, borderColor: C.line },
  pickViewText: { color: C.text, fontSize: 12, fontWeight: '800' },
  pickChoose: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 10, backgroundColor: C.accent },
  pickChooseText: { color: C.onAccent, fontSize: 12, fontWeight: '900' },
  headerBar: { paddingTop: 56, paddingHorizontal: 20, paddingBottom: 4, backgroundColor: C.bg },
  savedOk: { color: C.ok, fontSize: 14, fontWeight: '800', textAlign: 'center', marginBottom: 12 },
  vidRow: {
    flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, backgroundColor: C.card,
    borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 10, marginBottom: 8,
  },
  vidAsk: { color: C.muted, fontSize: 13, fontWeight: '700', width: '100%' },
  vidNext: { flex: 1, alignItems: 'center', paddingVertical: 13, borderRadius: 12, backgroundColor: C.card2, borderWidth: 1.5, borderColor: C.accent },
  vidNextText: { color: C.accentText, fontSize: 14, fontWeight: '800' },
  vidOk: { flex: 1, alignItems: 'center', paddingVertical: 13, borderRadius: 12, backgroundColor: C.accent },
  vidOkText: { color: C.onAccent, fontSize: 14, fontWeight: '900' },
  vidInfo: { color: C.muted, fontSize: 12, width: '100%' },
  savedMini: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(34, 197, 94, 0.12)',
    borderWidth: 1, borderColor: C.ok, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 12, marginBottom: 10,
  },
  savedMiniText: { flex: 1, color: C.ok, fontSize: 12, fontWeight: '800' },
  savedMiniBtnBox: { backgroundColor: C.card2, borderRadius: 10, paddingVertical: 7, paddingHorizontal: 12 },
  savedMiniBtn: { color: C.text, fontSize: 12, fontWeight: '800' },
  savedMiniX: { color: C.muted, fontSize: 16, fontWeight: '900', paddingHorizontal: 4 },
  histSetLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  histSetNum: { color: C.muted, fontSize: 14, fontWeight: '700' },
  exoMedia: { marginBottom: 6, borderRadius: 16, overflow: 'hidden', backgroundColor: C.card },
  footerBar: {
    backgroundColor: C.bg, borderTopWidth: 1, borderTopColor: C.line,
    paddingTop: 10, paddingBottom: 24, paddingHorizontal: 16,
  },
  footerRow: { flexDirection: 'row', gap: 10 },
  footerNext: { flex: 1, backgroundColor: C.accent, borderRadius: 16, paddingVertical: 18, alignItems: 'center' },
  footerNextText: { color: C.onAccent, fontSize: 17, fontWeight: '900' },
  footerQuit: {
    borderWidth: 1.5, borderColor: C.line, backgroundColor: C.card2, borderRadius: 16,
    paddingVertical: 18, paddingHorizontal: 18, alignItems: 'center',
  },
  footerQuitText: { color: C.muted, fontSize: 14, fontWeight: '800' },
  autoInfo: { color: C.accentText, fontSize: 13, fontWeight: '800', textAlign: 'center', marginBottom: 8 },
  autoBtn: {
    backgroundColor: C.accent, borderRadius: 16, paddingVertical: 17, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 10,
  },
  autoBtnText: { color: C.onAccent, fontSize: 16, fontWeight: '900', textAlign: 'center' },
  serCard: {
    backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 16,
    padding: 12, marginBottom: 10,
  },
  serCardActive: { borderColor: C.accent, borderWidth: 1.5 },
  serHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  serNum: { color: C.text, fontSize: 24, fontWeight: '900' },
  serLabel: { color: C.muted, fontSize: 14, fontWeight: '700' },
  serDone: { flex: 1, color: C.text, fontSize: 15, fontWeight: '800', textAlign: 'right' },
  serCheck: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: C.card2, alignItems: 'center', justifyContent: 'center',
  },
  serCheckText: { color: C.ok, fontSize: 18, fontWeight: '900' },
  serValidate: { backgroundColor: C.accent, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 20 },
  serValidateText: { color: C.onAccent, fontSize: 15, fontWeight: '900' },
  serInfoRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  serInfoLabel: { color: C.text, fontSize: 14, fontWeight: '700' },
  dayAddRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  dayAddBtn: {
    flex: 1, alignItems: 'center', paddingVertical: 13, borderRadius: 14,
    backgroundColor: C.card2, borderWidth: 1, borderColor: C.line,
  },
  dayAddText: { color: C.accentText, fontSize: 13, fontWeight: '800' },
}));
