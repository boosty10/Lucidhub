/* Shared duck renderer, colors and accessories — extracted from the knockout game. */
    const PALETTE = [
        ['sunshine','Sunshine','#f9d23c','#dba624','#e88d27'], ['apricot','Apricot','#f6b77e','#d98651','#b85b31'],
        ['coral','Coral','#f29175','#d56b51','#e4a12d'], ['cherry','Cherry','#df5b70','#a82f4c','#edac55'],
        ['mint','Mint','#98ddbd','#59ad8a','#e7a33c'], ['seafoam','Seafoam','#66c6c3','#339491','#e4a354'],
        ['sky','Sky','#a4c9f0','#709ccc','#e69b42'], ['blueberry','Blueberry','#638bd2','#4265a6','#efb151'],
        ['lavender','Lavender','#cfb9ed','#9d85cc','#e99c53'], ['grape','Grape','#9c70bc','#704991','#e8af59'],
        ['blush','Blush','#e9b1d6','#c77dae','#e99c50'], ['cocoa','Cocoa','#a9775e','#754b3b','#edb164'],
        ['ink','Ink','#586681','#333e59','#e5a13c'], ['snow','Snow','#f5edda','#c9bea9','#e7a049']
    ].map(([id, name, body, shade, bill]) => ({id, name, body, shade, bill}));
    const ACCESSORIES = [['none','None'],['top-hat','Top hat'],['crown','Crown'],['sunglasses','Sunglasses'],['cowboy-hat','Cowboy hat'],['party-hat','Party hat'],['bow','Bow'],['headphones','Headphones'],['pirate-hat','Pirate hat'],['santa-hat','Santa hat'],['chain','Chain'],['wizard-hat','Wizard hat'],['halo','Halo']];

function lookFor(look) {
    const raw = look && typeof look === 'object' ? look : {};
    const color = PALETTE.find(c => c.id === raw.colorId) || PALETTE[0];
    const accessoryId = ACCESSORIES.some(a => a[0] === raw.accessoryId) ? raw.accessoryId : 'none';
    return { colorId: color.id, accessoryId, name: color.name, body: color.body, shade: color.shade, bill: color.bill };
}

    function drawDuck(ctx, x, y, s, c) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(s, s);
        ctx.fillStyle = '#075c7a55';
        ctx.beginPath();
        ctx.ellipse(0, 17, 35, 8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c.body;
        ctx.beginPath();
        ctx.moveTo(-37, -3);
        ctx.quadraticCurveTo(-31, 20, 0, 20);
        ctx.quadraticCurveTo(31, 19, 30, -1);
        ctx.quadraticCurveTo(22, -8, 7, -9);
        ctx.quadraticCurveTo(-8, -11, -19, -5);
        ctx.quadraticCurveTo(-32, -2, -37, -9);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(12, -17, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c.shade;
        ctx.beginPath();
        ctx.ellipse(-11, 4, 16, 8, -.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c.bill;
        ctx.beginPath();
        ctx.moveTo(26, -17);
        ctx.quadraticCurveTo(42, -15, 36, -9);
        ctx.lineTo(26, -9);
        ctx.fill();
        ctx.fillStyle = '#1b2525';
        ctx.beginPath();
        ctx.arc(18, -21, 2.2, 0, Math.PI * 2);
        ctx.fill();
        // Original, deliberately bold shapes stay legible on small ducks.
        const id = c.accessoryId;
        const poly = (points, fill) => { ctx.fillStyle = fill; ctx.beginPath(); points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y)); ctx.closePath(); ctx.fill(); };
        const line = (color, width, fn) => { ctx.strokeStyle=color; ctx.lineWidth=width; ctx.lineCap='round'; ctx.beginPath(); fn(); ctx.stroke(); };
        if (id === 'top-hat') { ctx.fillStyle='#172032'; ctx.fillRect(-2,-58,28,24); ctx.fillRect(-10,-36,44,6); ctx.fillStyle='#f5c518'; ctx.fillRect(-2,-40,28,4); }
        if (id === 'crown') { poly([[-6,-34],[-4,-54],[6,-42],[12,-56],[18,-42],[28,-54],[30,-34]],'#f5c518'); ctx.fillStyle='#d85268'; ctx.beginPath(); ctx.arc(12,-42,3,0,7); ctx.fill(); ctx.fillStyle='#6ec5e8'; ctx.beginPath(); ctx.arc(4,-40,2.2,0,7); ctx.arc(20,-40,2.2,0,7); ctx.fill(); }
        if (id === 'sunglasses') { line('#e8bb4a',2.4,()=>{ctx.moveTo(0,-23);ctx.lineTo(31,-23)}); ctx.fillStyle='#172032'; ctx.fillRect(2,-27,12,9); ctx.fillRect(16,-27,12,9); }
        if (id === 'cowboy-hat') { poly([[-2,-36],[2,-52],[12,-56],[22,-50],[28,-54],[32,-36]],'#8c542c'); line('#61391e',5,()=>{ctx.moveTo(-10,-35);ctx.quadraticCurveTo(14,-26,36,-35)}); }
        if (id === 'party-hat' || id === 'wizard-hat') { poly([[-4,-34],[12,-62],[28,-34]],id==='party-hat'?'#ef6e80':'#70529f'); line('#f5c518',3.2,()=>{ctx.moveTo(2,-42);ctx.lineTo(22,-42)}); if(id==='party-hat'){ctx.fillStyle='#f5c518';ctx.beginPath();ctx.arc(12,-62,4,0,7);ctx.fill();} else { ctx.fillStyle='#f5c518'; ctx.beginPath(); ctx.arc(8,-48,1.6,0,7); ctx.arc(16,-52,1.6,0,7); ctx.fill(); } }
        if (id === 'bow') { poly([[-2,-22],[-14,-32],[-14,-14],[2,-20],[16,-32],[16,-14]],'#e65c80'); ctx.fillStyle='#f6c45a';ctx.fillRect(-2,-24,8,8); }
        if (id === 'headphones') { line('#38485f',5,()=>ctx.arc(12,-18,20,Math.PI,Math.PI*2)); ctx.fillStyle='#1d2b41';ctx.beginPath();ctx.roundRect(-12,-26,9,16,3);ctx.roundRect(27,-26,9,16,3);ctx.fill(); }
        if (id === 'pirate-hat') { poly([[-10,-34],[-6,-52],[6,-46],[12,-56],[18,-46],[30,-52],[34,-34]],'#182033'); line('#e4b94c',2.4,()=>{ctx.moveTo(2,-38);ctx.lineTo(22,-38)}); }
        if (id === 'santa-hat') { poly([[-4,-34],[6,-58],[28,-50],[34,-40],[16,-46],[26,-34]],'#d94c55'); ctx.fillStyle='#fff5df';ctx.fillRect(-6,-38,32,6);ctx.beginPath();ctx.arc(34,-40,5,0,7);ctx.fill(); }
        if (id === 'chain') { line('#f5c518',3.4,()=>{ctx.moveTo(0,-2);ctx.quadraticCurveTo(12,16,26,-2)});ctx.fillStyle='#f5c518';ctx.beginPath();ctx.arc(13,8,4,0,7);ctx.fill(); }
        if (id === 'halo') { ctx.strokeStyle='#f5d66d';ctx.lineWidth=4;ctx.beginPath();ctx.ellipse(12,-48,18,6,0,0,7);ctx.stroke(); }
        ctx.restore();
    }

function paintDuck(canvas, look, scale) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const s = scale || Math.min(w / 120, h / 90);
    drawDuck(ctx, w / 2, h * 0.72, s, lookFor(look));
}

if (typeof window !== 'undefined') {
    window.DuckArt = { PALETTE, ACCESSORIES, lookFor, drawDuck, paintDuck };
}
