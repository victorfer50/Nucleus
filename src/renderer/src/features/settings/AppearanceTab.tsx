import { ZOOM_LEVELS, type AppearanceSettings, type ThemePreference } from '../../../../shared/types';
import { useSettings } from '../../stores/settings';
import { useTheme } from '../../stores/theme';
import { Segmented, Swatches, Switch } from '../../ui/controls';
import { Row, Section } from './parts';

export function AppearanceTab() {
  const appearance = useSettings((s) => s.appearance);
  const update = useSettings((s) => s.update);
  const preference = useTheme((s) => s.preference);
  const setPreference = useTheme((s) => s.setPreference);
  const set = (patch: Partial<AppearanceSettings>) => void update('appearance', patch);

  return (
    <>
      <Section title="Couleurs">
        <Row label="Thème" description="« Windows » suit le mode clair ou sombre du système.">
          <Segmented<ThemePreference>
            label="Thème"
            options={[
              { value: 'dark', label: 'Sombre' },
              { value: 'light', label: 'Clair' },
              { value: 'system', label: 'Windows' },
            ]}
            value={preference}
            onChange={setPreference}
          />
        </Row>
        <Row label="Couleur d’accent" description="Boutons, sélections et éléments actifs.">
          <Swatches value={appearance.accent} onChange={(accent) => set({ accent })} />
        </Row>
      </Section>

      <Section title="Lisibilité">
        <Row label="Taille de l’interface" description="Agrandit ou réduit tout le contenu de la fenêtre.">
          <Segmented<string>
            label="Taille de l’interface"
            options={ZOOM_LEVELS.map((z) => ({ value: String(z), label: `${Math.round(z * 100)} %` }))}
            value={String(appearance.zoom)}
            onChange={(v) => set({ zoom: Number(v) })}
          />
        </Row>
        <Switch
          label="Réduire les animations"
          description="Espace, transitions et apparitions deviennent instantanés."
          checked={appearance.reduceMotion}
          onChange={(reduceMotion) => set({ reduceMotion })}
        />
        <Row label="Densité des listes" description="« Compacte » affiche une ligne par conversation.">
          <Segmented<AppearanceSettings['density']>
            label="Densité des listes"
            options={[
              { value: 'comfortable', label: 'Confortable' },
              { value: 'compact', label: 'Compacte' },
            ]}
            value={appearance.density}
            onChange={(density) => set({ density })}
          />
        </Row>
        <Row
          label="Largeur du fil de conversation"
          description="Place occupée par les messages au centre de l’écran."
        >
          <Segmented<AppearanceSettings['chatWidth']>
            label="Largeur du fil de conversation"
            options={[
              { value: 'narrow', label: 'Étroite' },
              { value: 'normal', label: 'Normale' },
              { value: 'wide', label: 'Large' },
              { value: 'full', label: 'Pleine largeur' },
            ]}
            value={appearance.chatWidth}
            onChange={(chatWidth) => set({ chatWidth })}
          />
        </Row>
      </Section>

      <Section title="Espace Nucléus">
        <Switch
          label="Légende des types d’agents"
          description="Encadré en bas à gauche de l’espace."
          checked={appearance.showLegend}
          onChange={(showLegend) => set({ showLegend })}
        />
        <Switch
          label="Noms sous les particules"
          description="Masqués, ils apparaissent au survol et pour l’élément sélectionné."
          checked={appearance.showLabels}
          onChange={(showLabels) => set({ showLabels })}
        />
      </Section>
    </>
  );
}
