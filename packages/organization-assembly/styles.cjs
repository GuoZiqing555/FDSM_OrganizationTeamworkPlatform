'use strict';

const {defaultTheme,taskColors}=require('./theme.cjs');

// Profiles are compiled with the app. Only their IDs and optional hex overrides are persisted.
const sans='"Segoe UI Variable Text","PingFang SC","Microsoft YaHei UI",system-ui,sans-serif';
const geometric='"Avenir Next",Bahnschrift,"HarmonyOS Sans SC",'+sans;
const serif='Georgia,"Songti SC","Noto Serif CJK SC",SimSun,serif';
const mono='ui-monospace,Consolas,"SFMono-Regular","Microsoft YaHei UI",monospace';
function design(name,description,palette,shape){
 const {primary,accent,background,surface,text,border,sidebar,active,button,inverse=false}=palette;
 const {card,control,display=sans,body=sans,weight=700,tracking='-.025em',line=1,shadow='none'}=shape;
 const light='#ffffff',dark='#131521';
 const colors=palette===defaultTheme?defaultTheme:{...defaultTheme,...taskColors(palette.tasks),primary,primaryHover:inverse?light:text,accentSurface:accent,background,surface,text,
   muted:inverse?'#b0b8c9':'#656976',border,sidebar,navigationActive:active,navigationText:text,
   button,buttonText:inverse?dark:light,quietButton:surface,quietButtonText:text};
 return {name,description,colors,tokens:{cardRadius:card+'px',controlRadius:control+'px',display,body,
  weight:String(weight),tracking,stroke:line+'px',shadow}};
}

const styles={
 classic:design('经典蓝','轻巧圆角与熟悉的蓝白布局',defaultTheme,{card:14,control:8}),
 grid:design('蓝图印刷','钴蓝撞柠黄，直角与硬边投影',
  {tasks:['#f01e48','#ed6300','#2353fa','#7884aa'],
   primary:'#173dce',accent:'#fff39b',background:'#f6f5ed',surface:'#ffffff',text:'#111525',border:'#171829',
   sidebar:'#193ed6',active:'#ffed56',button:'#183ed9'},
  {card:0,control:0,display:geometric,weight:850,line:2,tracking:'-.04em',shadow:'3px 3px 0 var(--org-border)'}),
 journal:design('杏纸画报','暖纸色、朱红与宋体标题',
  {tasks:['#ea422f','#dc7000','#117fbe','#978194'],
   primary:'#a7321e',accent:'#fbe0bb',background:'#f8f1e6',surface:'#fffcf6',text:'#35291f',border:'#dccbb4',
   sidebar:'#352e27',active:'#ffe1aa',button:'#b3331e'},
  {card:3,control:3,display:serif,tracking:'.04em'}),
 tide:design('薄荷海湾','深海绿配蜜桃粉，圆润大卡片',
  {tasks:['#f34561','#e16e00','#009883','#70958e'],
   primary:'#016759',accent:'#ffdfd2',background:'#e7f4ef',surface:'#fbfffd',text:'#123a35',border:'#c8e2d9',
   sidebar:'#074b45',active:'#ffb99d',button:'#006c60'},
  {card:24,control:28,display:geometric,weight:750,shadow:'0 6px 20px rgb(0 75 61 / 6%)'}),
 graphite:design('石墨商务','墨蓝、琥珀金与紧凑小圆角',
  {tasks:['#e63358','#db7400','#186fdb','#7389a6'],
   primary:'#224c7c',accent:'#fff0cd',background:'#eef1f5',surface:'#ffffff',text:'#182c43',border:'#d4dce6',
   sidebar:'#142539',active:'#f5c267',button:'#234d78'},
  {card:6,control:4,display:sans,weight:650,tracking:'-.015em',shadow:'0 2px 5px rgb(26 49 73 / 6%)'}),
 lilac:design('紫藤花园','丁香紫搭青梨绿，柔和胶囊按钮',
  {tasks:['#f13778','#e46d00','#8951f5','#9584b5'],
   primary:'#6033b6',accent:'#ebe2ff',background:'#f3f0fb',surface:'#ffffff',text:'#2b1c40',border:'#e1d9ee',
   sidebar:'#39255f',active:'#dafa93',button:'#6337b8'},
  {card:18,control:26,display:geometric,shadow:'0 6px 20px rgb(54 22 93 / 8%)'}),
 dusk:design('午夜终端','暗紫底与青柠高光，等宽标题',
  {tasks:['#ff7089','#ffbd44','#aded56','#a298cc'],
   primary:'#c2b0ff',accent:'#423864',background:'#13121d',surface:'#211f30',text:'#f3f2fc',border:'#423e58',
   sidebar:'#191627',active:'#b3a1ff',button:'#c3f87a',inverse:true},
  {card:8,control:5,display:mono,tracking:'0em'}),
 pop:design('橘子汽水','明橙与群青，粗体几何标题',
  {tasks:['#ff3842','#f45b00','#5152ff','#8985b2'],
   primary:'#3137b0',accent:'#ffdcb9',background:'#fff6ee',surface:'#fffefe',text:'#221f4b',border:'#e9d6ca',
   sidebar:'#ff9350',active:'#31269d',button:'#3227ab'},
  {card:16,control:10,display:geometric,weight:850,tracking:'-.04em',shadow:'0 4px 0 var(--org-accentSurface)'}),
 signal:design('黑白信号','高对比黑白分区，亮黄导航',
  {tasks:['#ec0036','#e86800','#004bff','#707789'],
   primary:'#101010',accent:'#fff394',background:'#ffffff',surface:'#ffffff',text:'#000000',border:'#000000',
   sidebar:'#000000',active:'#ffe000',button:'#000000'},
  {card:0,control:0,weight:800,line:2,tracking:'0em'}),
};
module.exports={styles};
