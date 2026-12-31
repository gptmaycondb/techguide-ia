// Nativo: sem moldura (a tela do aparelho é a largura do app).
// Na web, src/appFrame.web.js limita o conteúdo a ~820 px, centralizado. A moldura fica no
// cabeçalho, no conteúdo e na barra de abas — não na raiz —, porque o assistente, o tour e o
// menu lateral se posicionam pela janela inteira (Dimensions/measureInWindow).
export const appFrame = null;
