import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  ActivityIndicator, SafeAreaView,
} from 'react-native';
import { appAlert } from './appAlert';
import * as FileSystem from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BRAND_GROUPS } from './data';
import { colors as C, radius, spacing } from './theme';
import Tag from './components/Tag';
import SurfaceCard from './components/SurfaceCard';
import StatusBadge from './components/StatusBadge';
import ActionButton from './components/ActionButton';
import { downloadManual, verifyDownloadedManual, getPartialPct, removeManualFiles } from './manualDownload';
import IconButton from './components/IconButton';
import { favoriteId, isFavorite } from './favorites';
import { openManualPdf } from './manualOpen';
import { OPENS_IN_BROWSER, openManualInBrowser } from './manualAccess';

export default function ManualsScreen({ favorites = [], onToggleFavorite = () => {} }) {
  const [loading, setLoading] = useState({});
  const [progress, setProgress] = useState({});
  const [downloaded, setDownloaded] = useState({});
  // Percentual do download interrompido que pode continuar de onde parou
  const [partial, setPartial] = useState({});
  // Manuais com toque em processamento: bloqueia toque duplo já antes do 1º await
  const busyRef = useRef(new Set());
  // Expandir: brand → model → manuals
  const [expandedBrand, setExpandedBrand] = useState({ hp: true, ricoh: true });
  const [expandedModel, setExpandedModel] = useState({});

  useEffect(() => {
    if (!OPENS_IN_BROWSER) checkDownloaded();
    // Expand first model of each brand by default
    const modelExp = {};
    BRAND_GROUPS.forEach(b => {
      if (b.models[0]) modelExp[b.models[0].id] = true;
    });
    setExpandedModel(modelExp);
  }, []);

  // PDF inválido (página de erro do Drive, arquivo truncado, inclusive baixado por versões
  // antigas) é apagado e aparece como não baixado.
  async function checkDownloaded() {
    const status = {};
    const partialStatus = {};
    for (const brand of BRAND_GROUPS) {
      for (const model of brand.models) {
        for (const m of model.manuals) {
          try {
            status[m.id] = await verifyDownloadedManual(m, { fs: FileSystem });
            partialStatus[m.id] = status[m.id] ? null : await getPartialPct(m, { fs: FileSystem, storage: AsyncStorage });
          } catch {
            status[m.id] = false;
          }
        }
      }
    }
    setDownloaded(status);
    setPartial(partialStatus);
  }

  async function handlePdf(manual) {
    if (!manual.url) {
      appAlert('Em breve', 'Este manual ainda não está disponível para download.\nAguarde a próxima atualização!');
      return;
    }
    if (OPENS_IN_BROWSER) {
      openManualInBrowser(manual);
      return;
    }

    if (busyRef.current.has(manual.id)) return;
    busyRef.current.add(manual.id);
    try {
      await openOrDownload(manual);
    } finally {
      busyRef.current.delete(manual.id);
    }
  }

  async function openOrDownload(manual) {
    if (await verifyDownloadedManual(manual, { fs: FileSystem })) {
      try { await openManualPdf(manual); } catch (e) { appAlert('Erro ao abrir', e.message); }
      return;
    }
    setDownloaded(d => ({ ...d, [manual.id]: false }));

    setLoading(l => ({ ...l, [manual.id]: true }));
    setProgress(p => ({ ...p, [manual.id]: partial[manual.id] || 0 }));

    let result;
    try {
      result = await downloadManual(manual, {
        fs: FileSystem,
        storage: AsyncStorage,
        onProgress: pct => setProgress(p => ({ ...p, [manual.id]: pct })),
      });
    } catch (e) {
      result = { status: 'interrupted', pct: null };
    }

    setLoading(l => ({ ...l, [manual.id]: false }));
    setProgress(p => ({ ...p, [manual.id]: 0 }));

    if (result.status === 'done') {
      setDownloaded(d => ({ ...d, [manual.id]: true }));
      setPartial(pp => ({ ...pp, [manual.id]: null }));
      return;
    }
    if (result.status === 'interrupted') {
      setPartial(pp => ({ ...pp, [manual.id]: result.pct ?? 0 }));
      appAlert(
        'Download interrompido',
        `${result.pct ? `Parou em ${result.pct}%. ` : ''}O que já foi baixado está guardado: toque em "Continuar" para seguir de onde parou.`,
        [
          { text: 'Depois', style: 'cancel' },
          { text: 'Continuar', onPress: () => handlePdf(manual) },
        ],
      );
      return;
    }
    setPartial(pp => ({ ...pp, [manual.id]: null }));
    appAlert('Erro no download', result.status === 'invalid'
      ? 'O arquivo recebido não é um PDF válido. Tente novamente mais tarde.'
      : 'Não foi possível baixar o manual. Tente novamente.');
  }

  async function deletePdf(manual) {
    appAlert('Remover', 'Remover o arquivo baixado?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Remover', style: 'destructive', onPress: async () => {
          await removeManualFiles(manual, { fs: FileSystem, storage: AsyncStorage });
          setDownloaded(d => ({ ...d, [manual.id]: false }));
          setPartial(pp => ({ ...pp, [manual.id]: null }));
        }
      },
    ]);
  }

  function toggleBrand(id) {
    setExpandedBrand(e => ({ ...e, [id]: !e[id] }));
  }

  function toggleModel(id) {
    setExpandedModel(e => ({ ...e, [id]: !e[id] }));
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {BRAND_GROUPS.map(brand => (
          <View key={brand.id} style={styles.brandBlock}>

            {/* ── Brand Header ─────────────────────────────── */}
              <SurfaceCard
                as={TouchableOpacity}
              style={[styles.brandHeader, { borderColor: brand.color + '50' }]}
              onPress={() => toggleBrand(brand.id)}
              activeOpacity={0.8}
            >
              <View style={[styles.brandIconBadge, { backgroundColor: brand.color + '22', borderColor: brand.color + '60' }]}>
                <Text style={styles.brandIcon}>{brand.icon}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.brandLabel, { color: brand.color }]}>{brand.label}</Text>
                <Text style={styles.brandSubtitle}>{brand.subtitle}</Text>
              </View>
              <Text style={[styles.arrow, { color: brand.color }]}>
                {expandedBrand[brand.id] ? '▲' : '▼'}
              </Text>
              </SurfaceCard>

            {/* ── Models inside brand ───────────────────────── */}
            {expandedBrand[brand.id] && brand.models.map(model => (
              <View key={model.id} style={styles.modelBlock}>

                {/* Model Header */}
                  <SurfaceCard
                    as={TouchableOpacity}
                  style={[styles.modelHeader, { borderLeftColor: model.color }]}
                  onPress={() => toggleModel(model.id)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.modelIcon}>{model.icon}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.modelLabel, { color: model.color }]}>{model.label}</Text>
                    <Text style={styles.modelSubtitle}>{model.subtitle}</Text>
                  </View>
                  <Text style={[styles.arrow, { color: model.color }]}>
                    {expandedModel[model.id] ? '▲' : '▼'}
                  </Text>
                  </SurfaceCard>

                {/* Manuals in model */}
                {expandedModel[model.id] && model.manuals.map(manual => {
                  const isLoading = !!loading[manual.id];
                  const pct = progress[manual.id] || 0;
                  const isDone = !!downloaded[manual.id];
                  const partialPct = partial[manual.id];
                  const canResume = !isDone && partialPct !== null && partialPct !== undefined;
                  const isUnavailable = !manual.url;

                  return (
                    <SurfaceCard key={manual.id} style={[styles.card, { borderLeftColor: manual.color }]}>
                      <View style={styles.cardHeader}>
                        <Text style={styles.cardIcon}>{manual.icon}</Text>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.cardTitle}>{manual.title}</Text>
                          <Text style={styles.cardSubtitle}>{manual.subtitle}</Text>
                        </View>
                        {isDone && (
                          <StatusBadge icon="✓" tone="offline" size={24} style={styles.badge} textStyle={styles.badgeText} />
                        )}
                        {isUnavailable && (
                          <StatusBadge icon="⏳" tone="alert" size={24} style={styles.badge} textStyle={[styles.badgeText, { color: C.alert }]} />
                        )}
                        <IconButton
                          icon={isFavorite(favorites, favoriteId('manual', `${model.id}:${manual.id}`)) ? '★' : '☆'}
                          onPress={() => onToggleFavorite({ type: 'manual', id: favoriteId('manual', `${model.id}:${manual.id}`), label: manual.title, meta: `${model.label} · ${manual.subtitle}`, color: model.color, modelId: model.id, manualId: manual.id })}
                          style={styles.favoriteBtn}
                          iconStyle={isFavorite(favorites, favoriteId('manual', `${model.id}:${manual.id}`)) ? styles.favoriteFilled : styles.favoriteOutline}
                        />
                      </View>

                      <View style={styles.tagsRow}>
                        {manual.tags.map(t => (
                          <Tag key={t} label={t} color={manual.color} size="compact" />
                        ))}
                      </View>

                      {isLoading && pct > 0 && (
                        <View style={styles.progressWrap}>
                          <View style={styles.progressBg}>
                            <View style={[styles.progressFill, { width: pct + '%', backgroundColor: manual.color }]} />
                          </View>
                          <Text style={styles.progressText}>{pct}%</Text>
                        </View>
                      )}

                      <View style={styles.btns}>
                        <ActionButton
                          style={[
                            styles.btnMain,
                            {
                              backgroundColor: isLoading
                                ? C.surface2
                                : isUnavailable
                                  ? C.surface2
                                  : manual.color
                            },
                            isUnavailable && { borderWidth: 1, borderColor: C.alert + '44' },
                          ]}
                          onPress={() => handlePdf(manual)}
                          disabled={isLoading}
                        >
                          {isLoading ? (
                            <View style={styles.btnRow}>
                              <ActivityIndicator size="small" color={manual.color} />
                              <Text style={[styles.btnLoadText, { color: manual.color }]}>
                                {pct > 0 ? `${pct}%` : 'Baixando...'}
                              </Text>
                            </View>
                          ) : isUnavailable ? (
                            <Text style={[styles.btnText, { color: C.alert }]}>⏳ Em breve</Text>
                          ) : (
                            <Text style={styles.btnText}>{OPENS_IN_BROWSER ? '↗ Abrir no Drive' : isDone ? '📂 Abrir' : canResume ? `⏯ Continuar download${partialPct ? ` (${partialPct}%)` : ''}` : '⬇ Baixar e Abrir'}</Text>
                          )}
                        </ActionButton>
                        {isDone && !isLoading && (
                          <TouchableOpacity style={styles.btnDel} onPress={() => deletePdf(manual)}>
                            <Text style={styles.btnDelText}>🗑</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </SurfaceCard>
                  );
                })}
              </View>
            ))}
          </View>
        ))}

        <View style={styles.footer}>
          <Text style={styles.footerText}>
            📥 Baixe os manuais para consulta offline em campo{'\n'}
            🔍 Pesquise códigos de erro e procedimentos na aba Consulta{'\n'}
            🗑 Toque na lixeira para remover e liberar espaço
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: spacing.md, gap: spacing.md, paddingBottom: 30 },

  // Brand
  brandBlock: { gap: 8 },
  brandHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: C.surface, borderRadius: radius.card, padding: 14,
    borderWidth: 1,
  },
  brandIconBadge: {
    width: 38, height: 38, borderRadius: radius.md, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  brandIcon: { fontSize: 20 },
  brandLabel: { fontSize: 16, fontWeight: '800' },
  brandSubtitle: { color: C.dim, fontSize: 11, marginTop: 2 },

  // Model
  modelBlock: { gap: 6, marginLeft: 4 },
  modelHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: C.surface2, borderRadius: radius.md, padding: 12,
    borderLeftWidth: 3, borderWidth: 1, borderColor: C.border,
  },
  modelIcon: { fontSize: 18 },
  modelLabel: { fontSize: 13, fontWeight: '700' },
  modelSubtitle: { color: C.dim, fontSize: 10, marginTop: 1 },

  arrow: { fontSize: 11, fontWeight: '700' },

  // Manual card
  card: {
    backgroundColor: C.surface, borderRadius: radius.card, padding: 14,
    borderLeftWidth: 3, borderWidth: 1, borderColor: C.border,
    marginLeft: 12, gap: 8,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardIcon: { fontSize: 20 },
  cardTitle: { color: C.text, fontSize: 13, fontWeight: '700' },
  cardSubtitle: { color: C.dim, fontSize: 10, marginTop: 1 },
  badge: {
    backgroundColor: C.offlineSurface, borderWidth: 1, borderColor: C.success,
    borderRadius: radius.md, width: 24, height: 24, alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { color: C.success, fontSize: 11, fontWeight: '700' },
  favoriteBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: 'transparent', borderWidth: 0 },
  favoriteFilled: { color: C.alert, fontSize: 19 },
  favoriteOutline: { color: '#AEB6C4', fontSize: 19 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  progressWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  progressBg: { flex: 1, height: 6, backgroundColor: C.surface2, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3 },
  progressText: { color: C.text, fontSize: 11, fontWeight: '600', minWidth: 30 },
  btns: { flexDirection: 'row', gap: 8 },
  btnMain: {
    flex: 1, borderRadius: radius.md, paddingVertical: 12,
    alignItems: 'center', justifyContent: 'center', minHeight: 46,
  },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  btnText: { color: C.white, fontSize: 13, fontWeight: '700' },
  btnLoadText: { fontSize: 12, fontWeight: '600' },
  btnDel: {
    width: 46, height: 46, borderRadius: radius.md, backgroundColor: C.dangerSurface,
    borderWidth: 1, borderColor: C.dangerBorder, alignItems: 'center', justifyContent: 'center',
  },
  btnDelText: { fontSize: 18 },
  footer: {
    padding: 14, backgroundColor: C.surface, borderRadius: radius.card,
    borderWidth: 1, borderColor: C.border, alignItems: 'center',
  },
  footerText: { color: C.muted, fontSize: 11, textAlign: 'center', lineHeight: 20 },
});
