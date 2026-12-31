// What extensions do in frames without an origin: they reach for something the sandbox refuses.
document.documentElement.dataset.extension = 'here';
setTimeout(() => {
  throw new Error('chyba rozšírenia');
}, 0);
void Promise.reject(new Error('odmietnutie rozšírenia'));
