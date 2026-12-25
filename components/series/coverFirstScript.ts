/**
 * Lets a series' cover have the connection to itself on a cold load. On a slow one the browser starts the photographs of
 * the first rows, a screen or more down, while the cover is still on its way, and they share the line with it.
 *
 * It runs inline, just after the sequence, before the first layout, which is when lazy photographs start. It hides the
 * pictures under the first screen, in their frames, which keep their place, and a hidden lazy picture isn't fetched. It
 * shows them again when the cover is in or has failed, when anything scrolls, or after 4 seconds, whichever is first, by
 * itself, whatever becomes of the page's own script. It does nothing with the cover already there, as on Back, and with
 * JavaScript off it never runs, so the photographs load as they did. `hidden` isn't a prop React gave them, so hydration
 * leaves it alone.
 */
export const COVER_FIRST_SCRIPT = `(function(){try{
var c=document.querySelector('#series-cover img'),d=document,w=window;
if(!c||c.complete)return;
var h=[].filter.call(d.querySelectorAll('[aria-labelledby="series-sequence"] li picture'),function(p){return p.parentNode.getBoundingClientRect().top>w.innerHeight});
function show(){h.forEach(function(p){p.hidden=false});h=[];w.removeEventListener('scroll',show)}
setTimeout(show,4000);
h.forEach(function(p){p.hidden=true});
c.addEventListener('load',show);c.addEventListener('error',show);w.addEventListener('scroll',show,{passive:true});
}catch(e){}})()`;
