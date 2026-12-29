const ToastMotion = {
  dismiss(node) {
    if (!node?.isConnected || node.dataset.exiting) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !node.animate) {
      node.remove();
      return;
    }
    node.dataset.exiting = 'true';
    node.style.pointerEvents = 'none';
    const {opacity,transform} = getComputedStyle(node);
    const animation = node.animate([{opacity,transform},{opacity:0,transform:'translateY(8px) scale(.98)'}],
      {duration:180,easing:'ease-in',fill:'forwards'});
    const remove = () => node.remove();
    animation.finished.then(remove,remove);
  }
};
