import React, { useRef, useEffect } from 'react';
import {
  View, Text, Image, TouchableOpacity, StyleSheet, Animated, useWindowDimensions,
} from 'react-native';
import { colors as C, radius } from './theme';
import SurfaceCard from './components/SurfaceCard';
import { BUBBLE_SIZE, clampSpotlight, getTourBubblePosition, getTourBalloonPosition } from './tutorialLayout';

// Assistente do tutorial: aparece SÓ enquanto o tutorial está aberto (1ª vez do usuário ou
// "Ver tutorial" no menu). Não tem dicas nem arrastar. As medidas vêm de useWindowDimensions a
// cada renderização — no site a janela muda de tamanho depois de carregar (redimensionar,
// barra do navegador, teclado, girar), e medidas guardadas no carregamento erravam a posição.

export default function TutorialAssistant({ tour }) {
  const { width: W, height: H } = useWindowDimensions();
  const spotlight = clampSpotlight(tour?.spotlight, W, H);
  const bubble = getTourBubblePosition(spotlight, W, H);
  const pan = useRef(new Animated.ValueXY(bubble)).current;
  const cardAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!tour) return;
    Animated.spring(pan, { toValue: bubble, tension: 110, friction: 10, useNativeDriver: false }).start();
  }, [Boolean(tour), bubble.x, bubble.y, pan]);

  useEffect(() => {
    if (!tour) return;
    cardAnim.setValue(0.82);
    Animated.spring(cardAnim, { toValue: 1, tension: 120, friction: 8, useNativeDriver: false }).start();
  }, [Boolean(tour), tour?.step, cardAnim]);

  if (!tour) return null;
  const balloon = getTourBalloonPosition(bubble, spotlight, W, H);

  return (
    <View style={styles.root} pointerEvents="auto">
      <View style={styles.overlay} pointerEvents="auto">
        {spotlight ? <>
          <View style={[styles.shade, { top: 0, left: 0, right: 0, height: spotlight.y }]} />
          <View style={[styles.shade, { top: spotlight.y, left: 0, width: spotlight.x, height: spotlight.height }]} />
          <View style={[styles.shade, { top: spotlight.y, left: spotlight.x + spotlight.width, right: 0, height: spotlight.height }]} />
          <View style={[styles.shade, { top: spotlight.y + spotlight.height, left: 0, right: 0, bottom: 0 }]} />
          <View style={[styles.spotlightRing, { left: spotlight.x, top: spotlight.y, width: spotlight.width, height: spotlight.height }]} />
        </> : <View style={[styles.shade, StyleSheet.absoluteFillObject]} />}
      </View>

      <Animated.View style={[styles.balloon, { left: balloon.left, top: balloon.top, width: balloon.width }, { transform: [{ scale: cardAnim }] }]}>
        <View style={[styles.balloonTail, balloon.tail]} />
        <SurfaceCard variant="raised" style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardHeaderLabel}>{tour.welcome ? 'Boas-vindas' : `Passo ${tour.step} de ${tour.total}`}</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Fechar tutorial"
              onPress={tour.onSkip}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.closeBtn}
            >
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.cardDivider} />
          <Text selectable style={styles.cardText}>{tour.text}</Text>
          <View style={styles.cardDivider} />
          <View style={styles.actions}>
            <TouchableOpacity accessibilityRole="button" onPress={tour.onSkip} style={styles.skipBtn}><Text style={styles.skipText}>Pular</Text></TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" onPress={tour.onNext} style={styles.nextBtn}><Text style={styles.nextText}>{tour.isLast ? 'Concluir' : 'Próximo'}</Text></TouchableOpacity>
          </View>
        </SurfaceCard>
      </Animated.View>

      <Animated.View pointerEvents="none" style={[styles.bubbleWrap, { transform: [{ translateX: pan.x }, { translateY: pan.y }] }]}>
        <View style={styles.bubble}>
          <Image source={require('../assets/assistant.png')} style={styles.bubbleImg} />
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, zIndex: 70 },
  overlay: { ...StyleSheet.absoluteFillObject },
  shade: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.68)' },
  spotlightRing: { position: 'absolute', borderWidth: 2, borderColor: C.accent, borderRadius: radius.md },
  bubbleWrap: { position: 'absolute', top: 0, left: 0, width: BUBBLE_SIZE, height: BUBBLE_SIZE },
  bubble: {
    width: BUBBLE_SIZE, height: BUBBLE_SIZE, borderRadius: BUBBLE_SIZE / 2,
    borderWidth: 2.5, borderColor: C.accent, overflow: 'hidden', shadowColor: C.accent,
    shadowOpacity: 0.55, shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 8, backgroundColor: C.bg,
  },
  bubbleImg: { width: '100%', height: '100%', borderRadius: BUBBLE_SIZE / 2 },
  balloon: { position: 'absolute', zIndex: 2 },
  balloonTail: {
    position: 'absolute', width: 14, height: 14, backgroundColor: C.surface2, borderLeftWidth: 1,
    borderTopWidth: 1, borderColor: C.border, transform: [{ rotate: '45deg' }], zIndex: -1,
  },
  card: {
    width: '100%', backgroundColor: C.surface2, borderRadius: radius.lg, borderWidth: 1, borderColor: C.border,
    shadowColor: C.black, shadowOpacity: 0.45, shadowRadius: 20, shadowOffset: { width: 0, height: 6 }, elevation: 12, overflow: 'hidden',
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  cardHeaderLabel: { flex: 1, color: C.accent, fontSize: 12, fontWeight: '700', letterSpacing: 0.3 },
  closeBtn: { paddingHorizontal: 4 },
  closeText: { color: C.dim, fontSize: 16, fontWeight: '700' },
  cardDivider: { height: 1, backgroundColor: C.border },
  cardText: { color: C.text, fontSize: 14, lineHeight: 21, paddingHorizontal: 18, paddingVertical: 16 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 12 },
  skipBtn: { paddingHorizontal: 12, paddingVertical: 10 },
  skipText: { color: C.dim, fontSize: 13, fontWeight: '700' },
  nextBtn: { backgroundColor: C.accent, borderRadius: radius.sm, paddingHorizontal: 16, paddingVertical: 10 },
  nextText: { color: C.white, fontSize: 13, fontWeight: '800' },
});
