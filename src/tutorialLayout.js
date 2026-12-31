// Geometria do tutorial (função pura, testada em Node). W e H = tamanho ATUAL da janela,
// passado a cada renderização (useWindowDimensions) — nunca guardado no carregamento.
export const BUBBLE_SIZE = 62;
const EDGE_PADDING = 14;
const TOUR_GAP = 18;
const TOUR_SPOTLIGHT_PAD = 10;
const TOUR_BALLOON_H = 220;

function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

// Margem do destaque até a borda da janela: pequena, para o anel não sair de cima de um alvo
// colado na borda (o ☰ fica a ~12 px da borda direita no celular).
const SPOTLIGHT_EDGE = 4;

export function clampSpotlight(spotlight, W, H) {
  if (!spotlight?.width || !spotlight?.height) return null;
  const width = Math.min(spotlight.width + TOUR_SPOTLIGHT_PAD * 2, W - SPOTLIGHT_EDGE * 2);
  const height = Math.min(spotlight.height + TOUR_SPOTLIGHT_PAD * 2, H - SPOTLIGHT_EDGE * 2);
  return {
    x: clamp(spotlight.x - TOUR_SPOTLIGHT_PAD, SPOTLIGHT_EDGE, W - SPOTLIGHT_EDGE - width),
    y: clamp(spotlight.y - TOUR_SPOTLIGHT_PAD, SPOTLIGHT_EDGE, H - SPOTLIGHT_EDGE - height),
    width,
    height,
  };
}

export function getTourBubblePosition(spotlight, W, H) {
  if (!spotlight) return { x: W - BUBBLE_SIZE - EDGE_PADDING, y: H * 0.55 };
  const roomOnRight = spotlight.x + spotlight.width + TOUR_GAP + BUBBLE_SIZE <= W - EDGE_PADDING;
  const roomBelow = spotlight.y + spotlight.height + TOUR_GAP + BUBBLE_SIZE <= H - 60;
  return {
    x: clamp(roomOnRight ? spotlight.x + spotlight.width + TOUR_GAP : spotlight.x - BUBBLE_SIZE - TOUR_GAP, EDGE_PADDING, W - BUBBLE_SIZE - EDGE_PADDING),
    y: clamp(roomBelow ? spotlight.y + spotlight.height + TOUR_GAP : spotlight.y - BUBBLE_SIZE - TOUR_GAP, 60, H - BUBBLE_SIZE - 60),
  };
}

export function getTourBalloonPosition(bubble, spotlight, W, H) {
  const balloonW = Math.min(300, W - EDGE_PADDING * 2);
  const canSitRight = bubble.x + BUBBLE_SIZE + TOUR_GAP + balloonW <= W - EDGE_PADDING;
  const left = clamp(canSitRight ? bubble.x + BUBBLE_SIZE + TOUR_GAP : bubble.x - balloonW - TOUR_GAP, EDGE_PADDING, W - EDGE_PADDING - balloonW);
  const sitsBelowBubble = bubble.y + BUBBLE_SIZE + TOUR_GAP + TOUR_BALLOON_H <= H - 20;
  let top = sitsBelowBubble ? bubble.y + BUBBLE_SIZE + TOUR_GAP : bubble.y - TOUR_BALLOON_H - TOUR_GAP;

  // O balão explica o alvo sem cobri-lo.
  if (spotlight && top < spotlight.y + spotlight.height && top + TOUR_BALLOON_H > spotlight.y) {
    top = sitsBelowBubble ? bubble.y - TOUR_BALLOON_H - TOUR_GAP : bubble.y + BUBBLE_SIZE + TOUR_GAP;
  }
  top = clamp(top, 52, H - TOUR_BALLOON_H - 20);
  return {
    left,
    top,
    width: balloonW,
    tail: {
      left: clamp(bubble.x + BUBBLE_SIZE / 2 - left - 7, 16, balloonW - 30),
      [top > bubble.y ? 'top' : 'bottom']: -7,
    },
  };
}
