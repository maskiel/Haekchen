// Vor dem ersten Zeichnen, damit die Seite nicht hell aufblitzt.
try { var t = localStorage.getItem('hk.theme'); if (t) document.documentElement.dataset.theme = t } catch (e) {}
