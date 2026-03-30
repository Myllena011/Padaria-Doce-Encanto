const path = require("path");

// Pegar erros que fecham o servidor
process.on("uncaughtException", (err) => {
    console.error("💥 [FATAL] Exceção não capturada:", err);
});
process.on("unhandledRejection", (reason, promise) => {
    console.error(
        "💥 [FATAL] Rejeição não tratada em:",
        promise,
        "razão:",
        reason,
    );
});

require("dotenv").config({ path: path.resolve(__dirname, ".env") });
const express = require("express");
const { createClient } = require("@supabase/supabase-js");

// Configuração Supabase
const supabaseUrl = (process.env.SUPABASE_URL || "")
    .replace(/['"]/g, "")
    .trim();
const supabaseKey = (process.env.SUPABASE_KEY || "")
    .replace(/['"]/g, "")
    .trim();

console.log("🔌 Conectando ao Supabase:", supabaseUrl);
if (!supabaseUrl || !supabaseKey) {
    console.error(
        "❌ Erro: SUPABASE_URL ou SUPABASE_KEY não encontrados no .env",
    );
}

const supabase = createClient(supabaseUrl, supabaseKey);

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Servir imagens locais da pasta public
app.use("/public", express.static(path.join(__dirname, "../public")));

// --- API ROUTES ---

// Middleware Global de Log
app.use((req, res, next) => {
    console.log(
        `📡 [${new Date().toLocaleTimeString()}] ${req.method} ${req.url}`,
    );
    next();
});

// Middleware para verificar senha Admin
const requireAdmin = (req, res, next) => {
    const password = req.headers["x-admin-password"];
    if (password === ADMIN_PASSWORD) {
        next();
    } else {
        res.status(403).json({ error: "Acesso negado. Senha incorreta." });
    }
};

// Ler produtos (público)
app.get("/api/products", async (req, res) => {
    try {
        const { data, error } = await supabase
            .from("products")
            .select("*")
            .order("created_at", { ascending: false });

        if (error) {
            console.error("❌ Erro Supabase (products):", error);
            throw error;
        }
        res.json(data);
    } catch (err) {
        console.error("❌ Erro Servidor (GET /api/products):", err.message);
        res.status(500).json({ error: err.message });
    }
});

// Criar produto (admin)
app.post("/api/products", requireAdmin, async (req, res) => {
    try {
        const { name, description, price, stock, image_url, category } = req.body;
        const { data, error } = await supabase
            .from("products")
            .insert([{ name, description, price, stock, image_url, category }])
            .select();

        if (error) throw error;
        res.status(201).json(data[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Atualizar produto (admin)
app.put("/api/products/:id", requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { name, description, price, stock, image_url, category } = req.body;
        const { data, error } = await supabase
            .from("products")
            .update({ name, description, price, stock, image_url, category })
            .eq("id", id)
            .select();

        if (error) throw error;
        res.json(data[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Deletar produto (admin)
app.delete("/api/products/:id", requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { error } = await supabase.from("products").delete().eq("id", id);

        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Venda de produto (reduzir estoque)
app.post("/api/products/:id/venda", async (req, res) => {
    try {
        const { id } = req.params;

        // 1. Buscar produto atual
        const { data: product, error: fetchError } = await supabase
            .from("products")
            .select("stock")
            .eq("id", id)
            .single();

        if (fetchError) throw fetchError;

        if (product.stock <= 0) {
            return res.status(400).json({ error: "Produto fora de estoque." });
        }

        // 2. Atualizar reduzindo 1
        const { data, error: updateError } = await supabase
            .from("products")
            .update({ stock: product.stock - 1 })
            .eq("id", id)
            .select();

        if (updateError) throw updateError;
        res.json(data[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// IA Assistente de Marketing (admin)
app.post("/api/admin/ia-marketing", requireAdmin, async (req, res) => {
    try {
        const { tone } = req.body;
        
        // 1. Obter produtos do catálogo
        const { data: products, error } = await supabase.from("products").select("name, price, stock, category");
        if (error) throw error;
        
        const productsInfo = products.map(p => `- ${p.name} (${p.category || 'Outros'}): R$ ${p.price} | Estoque: ${p.stock} un.`).join("\n");
        
        const prompt = `Você é um assistente de marketing especialista em padarias artesanais e confeitarias de luxo. A padaria se chama "Doce Encanto".
Tom de voz desejado: ${tone || 'Encantador, luxuoso e apetitoso'}.
Aqui está nosso cardápio atual em estoque:
${productsInfo}

Com base nisso, gere:
1. Uma ideia de post criativa para o Instagram destacando 1 ou 2 produtos disponíveis.
2. Uma sugestão curta de estratégia de vendas/promoção para o dia.
Seja direto, não use enrolações. Use markdown.
`;

        // 2. Chamar OpenRouter
        const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: "nvidia/nemotron-3-super-120b-a12b:free",
                messages: [{ role: "user", content: prompt }]
            })
        });

        const json = await response.json();
        if (!response.ok) {
            console.error("❌ Erro OpenRouter:", json);
            throw new Error(json.error?.message || "Erro desconhecido na API de IA");
        }
        
        const iaText = json.choices?.[0]?.message?.content || "Desculpe, a IA não conseguiu gerar a estratégia.";
        res.json({ result: iaText });
    } catch (err) {
        console.error("❌ Erro Servidor (POST /api/admin/ia-marketing):", err.message);
        res.status(500).json({ error: err.message });
    }
});

// --- HTML FRONTEND ---

const htmlUI = `
<!DOCTYPE html>
<html lang="pt-BR">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Padaria Doce Encanto</title>
    <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,500;0,600;0,700&family=Lato:wght@300;400;700&display=swap" rel="stylesheet">
    <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
    <style>
        :root {
            --bg-color: #FDF8F9; /* Rosa puríssimo e sutil */
            --text-color: #3B2226; /* Marrom arroxeado profundo */
            --primary: #C58B98; /* Dusty Rose */
            --primary-hover: #A86B77; 
            --secondary: #FFFFFF;
            --border: #F0E2E4; 
            --danger: #B4515E;
            --success: #8EAA8F;
            --radius: 12px;
            --shadow: 0 15px 35px rgba(59, 34, 38, 0.05);
            --accent: #E5C5C9;
        }
        
        body.dark-mode {
            --bg-color: #1E1617; /* Deep Mocha */
            --text-color: #FDF8F9; /* Creamy White */
            --secondary: #2D2123; /* Dark Cocoa */
            --border: #3D2D2F; 
            --shadow: 0 15px 35px rgba(0, 0, 0, 0.4);
            --accent: #A86B77;
        }

        html {
            scroll-behavior: smooth;
            scroll-padding-top: 100px;
        }

        body {
            background-color: var(--bg-color);
            color: var(--text-color);
            font-family: 'Lato', sans-serif;
            -webkit-font-smoothing: antialiased;
            overflow-x: hidden;
            line-height: 1.6;
            transition: background-color 0.4s ease, color 0.4s ease;
        }
        
        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        h1, h2, h3, .logo {
            font-family: 'Playfair Display', serif;
            letter-spacing: 0.5px;
        }
        
        .section-title {
            font-size: 3rem;
            text-align: center;
            margin-bottom: 60px;
            color: var(--text-color);
            position: relative;
        }

        /* Animations */
        .reveal {
            opacity: 0;
            transform: translateY(30px);
            transition: all 0.8s cubic-bezier(0.2, 0.8, 0.2, 1);
        }
        
        .reveal.active {
            opacity: 1;
            transform: translateY(0);
        }

        header {
            background: rgba(255, 255, 255, 0.85);
            backdrop-filter: blur(12px);
            padding: 1rem 5%;
            display: flex;
            justify-content: space-between;
            align-items: center;
            box-shadow: 0 2px 15px rgba(0,0,0,0.03);
            position: sticky;
            top: 0;
            z-index: 1000;
        }

        .logo {
            font-size: 1.6rem;
            font-weight: 700;
            color: var(--primary-hover);
            display: flex;
            align-items: center;
            gap: 12px;
        }

        nav button {
            background: none;
            border: none;
            font-size: 0.95rem;
            font-weight: 600;
            color: var(--text-color);
            cursor: pointer;
            padding: 8px 15px;
            border-radius: 25px;
            transition: 0.3s;
        }

        nav button:hover {
            background: var(--border);
            color: var(--primary-hover);
        }

        /* --- SECTIONS --- */
        .section {
            padding: 100px 5%;
            border-bottom: 1px solid var(--border);
        }

        .hero-banner {
            height: 85vh;
            background: linear-gradient(rgba(30, 22, 23, 0.4), rgba(30, 22, 23, 0.4)), 
                        url('/public/hero2.png') center/cover;
            display: flex;
            align-items: center;
            justify-content: center;
            text-align: center;
            color: white;
        }

        .hero-banner h1 { font-size: 4.5rem; filter: drop-shadow(0 2px 10px rgba(0,0,0,0.3)); }
        .hero-banner p { font-size: 1.3rem; max-width: 650px; margin: 20px auto; }

        /* Differentials */
        .diff-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 30px;
        }

        .diff-card {
            background: var(--secondary);
            padding: 40px;
            border-radius: var(--radius);
            text-align: center;
            border: 1px solid var(--border);
            transition: 0.3s;
        }

        .diff-card:hover { transform: translateY(-10px); box-shadow: var(--shadow); }
        .diff-icon { font-size: 3rem; margin-bottom: 20px; display: block; }

        /* Carousel 3D */
        .carousel-stage {
            height: 550px;
            perspective: 2000px;
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
            overflow: hidden;
            background: radial-gradient(circle, rgba(197, 139, 152, 0.05) 0%, transparent 70%);
        }

        .product-card {
            position: absolute;
            width: 320px;
            background: var(--secondary);
            border-radius: var(--radius);
            box-shadow: var(--shadow);
            overflow: hidden;
            border: 1px solid var(--border);
            transition: transform 0.8s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.8s, filter 0.5s;
        }

        .product-img { width: 100%; height: 260px; object-fit: cover; }
        .product-info { padding: 25px; }
        .product-price { font-size: 1.5rem; font-weight: 700; color: var(--primary-hover); }

        /* Testimonials */
        .testimonial-slider {
            display: flex;
            gap: 20px;
            overflow-x: auto;
            padding: 20px 0;
            scroll-snap-type: x mandatory;
            scrollbar-width: none;
        }

        .testimonial-card {
            min-width: 300px;
            background: var(--secondary);
            padding: 30px;
            border-radius: var(--radius);
            box-shadow: var(--shadow);
            scroll-snap-align: center;
            border-left: 5px solid var(--primary);
        }

        /* Gallery */
        .gallery-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
            gap: 15px;
        }

        .gallery-item {
            height: 250px;
            border-radius: var(--radius);
            overflow: hidden;
            cursor: pointer;
        }

        .gallery-item img {
            width: 100%; height: 100%; object-fit: cover;
            transition: 0.5s;
        }

        .gallery-item:hover img { transform: scale(1.1); filter: brightness(0.8); }

        /* Footer */
        footer {
            background: var(--text-color);
            color: white;
            padding: 80px 5% 40px 5%;
        }

        .footer-grid {
            display: grid;
            grid-template-columns: 2fr 1fr 1fr ;
            gap: 50px;
            margin-bottom: 50px;
        }

        footer h4 { color: var(--accent); margin-bottom: 20px; font-family: 'Playfair Display'; font-size: 1.3rem; }
        footer p, footer li { opacity: 0.7; font-size: 0.9rem; margin-bottom: 10px; list-style: none; }
        footer a { color: white; text-decoration: none; transition: 0.3s; }
        footer a:hover { color: var(--accent); }

        /* Admin / Common UI */
        .btn {
            background: var(--primary);
            color: white;
            border: none;
            padding: 12px 25px;
            border-radius: 30px;
            font-weight: 700;
            cursor: pointer;
            transition: 0.3s;
            text-transform: uppercase;
            font-size: 0.8rem;
            letter-spacing: 1px;
        }

        .btn:hover { background: var(--primary-hover); transform: translateY(-2px); box-shadow: 0 5px 15px rgba(0,0,0,0.1); }

        .modal-overlay {
            position: fixed;
            top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(30, 22, 23, 0.7);
            backdrop-filter: blur(8px);
            z-index: 2000;
            display: none;
            align-items: center;
            justify-content: center;
        }

        .modal-overlay.active { display: flex; }

        .modal-content {
            background: var(--bg-color);
            padding: 40px;
            border-radius: var(--radius);
            width: 90%;
            max-width: 600px;
            max-height: 90vh;
            overflow-y: auto;
            box-shadow: 0 30px 60px rgba(0,0,0,0.3);
        }

        #cartDrawer {
            position: fixed;
            top: 0; right: -400px; width: 380px; height: 100%;
            background: var(--secondary);
            z-index: 1500;
            box-shadow: -10px 0 40px rgba(0,0,0,0.1);
            transition: 0.4s cubic-bezier(0.4, 0, 0.2, 1);
            display: flex; flex-direction: column;
        }

        .category-chip {
            padding: 10px 25px;
            border-radius: 30px;
            background: var(--secondary);
            border: 1px solid var(--border);
            cursor: pointer;
            transition: 0.3s;
            font-weight: 700;
        }

        .category-chip.active { background: var(--primary); color: white; border-color: var(--primary); }

        /* Grid */
        .product-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
            gap: 30px;
        }

        /* Status Badges */
        .status-badge {
            position: absolute;
            top: 15px; left: 15px;
            padding: 6px 14px;
            font-size: 0.7rem;
            font-weight: 700;
            text-transform: uppercase;
            border-radius: 30px;
            z-index: 5;
            box-shadow: 0 4px 10px rgba(0,0,0,0.1);
        }
        .status-badge.available { background: #8EAA8F; color: white; }
        .status-badge.low { background: #E5C56E; color: #3B2226; }
        .status-badge.out { background: #CCCCCC; color: #666; }

        @media (max-width: 768px) {
            .hero-banner h1 { font-size: 2.8rem; }
            .footer-grid { grid-template-columns: 1fr; }
            .about-grid { grid-template-columns: 1fr; }
            .modal-content { padding: 20px; }
            #cartDrawer { width: 100%; right: -100%; }
        }
    </style>
</head>
<body>

    <header>
        <div class="logo">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="display: block;">
                <!-- Abstract Elegant Tulip/Rose in Line art -->
                <path d="M12 21C12 21 8 16 8 11.5C8 8.5 10 6 12 6C14 6 16 8.5 16 11.5C16 16 12 21 12 21Z" stroke="var(--primary)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M12 21V16" stroke="var(--primary)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M12 16C10 14 9 12 9 12M12 16C14 14 15 12 15 12" stroke="var(--primary)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M12 11C11.5 9 12 6 12 6" stroke="var(--primary)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <span style="color: var(--text-color); font-weight: 600; font-family: 'Playfair Display'; font-style: italic;">Doce Encanto</span>
        </div>
        <nav style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;">
            <button class="dark-mode-toggle" onclick="toggleDarkMode()" style="background: none; border: none; font-size: 1.4rem; cursor: pointer; padding: 5px; margin-right: 15px;" title="Alternar Tema">🌙</button>
            <button onclick="scrollToSection('home')">Início</button>
            <button onclick="scrollToSection('about')">Tradição</button>
            <button onclick="scrollToSection('differentials')">Segredos</button>
            <button onclick="scrollToSection('catalog')">Menu</button>
            <button onclick="scrollToSection('testimonials')">Depoimentos</button>
            <button onclick="scrollToSection('gallery')">Galeria</button>
            <button onclick="scrollToSection('contact')">Contato</button>
            <button id="cartBtn" onclick="toggleCart()" style="position: relative; background: var(--primary); color: white; margin-left:10px;">
                🛒 <span id="cartCount" style="position: absolute; top: -5px; right: -5px; background: var(--danger); color: white; border-radius: 50%; padding: 2px 6px; font-size: 0.7rem; display: none;">0</span>
            </button>
            <div id="userAuthSection" style="margin-left:10px;"></div>
            <button onclick="switchTab('admin')" style="font-size: 0.7rem; opacity: 0.5;">Painel</button>
        </nav>
    </header>

    <main>
           <!-- CONTEÚDO UNIFICADO -->
        <div id="publicContent">
                  <!-- NOVO HERO BANNER -->
            <section id="home" class="hero-banner">
                <div class="container reveal">
                    <h1 style="font-family: 'Playfair Display'; font-style: italic;">Sabor Artesanal & Elegância</h1>
                    <p>Descubra uma experiência sensorial única com nossas criações feitas à mão, usando os melhores ingredientes da culinária requintada.</p>
                    <button class="btn" onclick="scrollToSection('catalog')">Conhecer o Cardápio</button>
                </div>
            </section>

            <!-- SOBRE A LOJA (LADO A LADO) -->
            <section id="about" class="section">
                <div class="container about-grid reveal">
                    <div>
                        <img src="/public/hero2.png?v=3" alt="Ambiente da Confeitaria" class="about-image" style="height: 600px;">
                    </div>
                    <div style="padding-left: 20px;">
                        <h2 class="section-title" style="text-align: left; font-size: 3.5rem; margin-bottom: 40px;">A Arte da Confeitaria</h2>
                        <div style="color: #555; font-size: 1.3rem; margin-bottom: 40px; line-height: 2;">
                            <p>Na <strong style="color: var(--text-color);">Doce Encanto</strong>, a confeitaria é elevada ao status de alta costura. Nossa jornada é movida pelo desejo de transformar ingredientes nobres em verdadeiras joias comestíveis, onde cada detalhe é esculpido com precisão e paixão.</p>
                            <br>
                            <p>Não seguimos apenas receitas; nós criamos experiências sensoriais que celebram os momentos mais doces da vida. Dos clássicos atemporais às inovações contemporâneas, nossa vitrine é um convite ao deleite absoluto.</p>
                        </div>
                        <img src="https://images.unsplash.com/photo-1509440159596-0249088772ff?w=400&q=80" alt="Assinatura" style="height: 90px; border-radius: 10px; object-fit: cover; opacity: 0.9;">
                    </div>
                </div>
            </section>

            <!-- DIFERENCIAIS -->
            <section id="differentials" class="section" style="background: #FFFDFD;">
                <div class="container reveal">
                    <h2 class="section-title">Nossos Segredos</h2>
                    <div class="diff-grid">
                        <div class="diff-card">
                            <span class="diff-icon">🥖</span>
                            <h3>Fermentação Natural</h3>
                            <p>Pães que respeitam o tempo da natureza, resultando em aromas e texturas inigualáveis.</p>
                        </div>
                        <div class="diff-card">
                            <span class="diff-icon">🍫</span>
                            <h3>Chocolate Belga</h3>
                            <p>Apenas os blends mais nobres do mundo entram em nossas receitas exclusivas.</p>
                        </div>
                        <div class="diff-card">
                            <span class="diff-icon">🍓</span>
                            <h3>Frutas Frescas</h3>
                            <p>Colhidas no auge do sabor para garantir o frescor que você merece.</p>
                        </div>
                    </div>
                </div>
            </section>

            <!-- DESTAQUES EM CARROSSEL -->
            <section id="featured" class="section">
                <div class="container reveal">
                    <h2 class="section-title">Destaques da Semana</h2>
                    <div class="carousel-stage" id="featuredCarousel">
                        <div style="opacity:0.5;">Carregando iguarias especiais...</div>
                    </div>
                </div>
            </section>

            <!-- CATÁLOGO COMPLETO -->
            <section id="catalog" class="section" style="background: var(--secondary);">
                <div class="container reveal">
                    <h2 class="section-title">Menu Principal</h2>
                    
                    <div class="products-view-header">
                        <div class="categories-chips" id="publicCategoriesGrid"></div>
                        <div class="search-container">
                            <span class="search-icon">🔍</span>
                            <input type="text" id="searchInput" placeholder="Buscar iguaria..." oninput="filterProducts()">
                        </div>
                    </div>
                    
                    <h3 id="currentCategoryTitle" style="color: var(--primary-hover); margin-bottom: 25px; font-size: 1.8rem; font-style: italic; font-family: 'Playfair Display', serif;">Todas as Delícias</h3>
                    <div class="product-grid" id="publicProductGrid"></div>
                </div>
            </section>

            <!-- DEPOIMENTOS -->
            <section id="testimonials" class="section" style="background: #F9F2F3;">
                <div class="container reveal">
                    <h2 class="section-title">Vozes de Encanto</h2>
                    <div class="testimonial-slider">
                        <div class="testimonial-card">
                            <p style="font-style: italic; font-size: 1.1rem; margin-bottom: 20px;">"O melhor pão de queijo que já provei na vida. O ambiente é acolhedor e o atendimento impecável!"</p>
                            <strong>— Maria Clara, Cliente Fiel</strong>
                        </div>
                        <div class="testimonial-card">
                            <p style="font-style: italic; font-size: 1.1rem; margin-bottom: 20px;">"Os bolos decorados são verdadeiras obras de arte. Além de lindos, são deliciosos!"</p>
                            <strong>— João Pedro, Crítico Gastronômico</strong>
                        </div>
                        <div class="testimonial-card">
                            <p style="font-style: italic; font-size: 1.1rem; margin-bottom: 20px;">"Um pedaço do céu em cada mordida. O café com leite é a combinação perfeita."</p>
                            <strong>— Ana Luiza, Sommelier</strong>
                        </div>
                    </div>
                </div>
            </section>

            <!-- GALERIA -->
            <section id="gallery" class="section">
                <div class="container reveal">
                    <h2 class="section-title">Nossa Vitrine</h2>
                    <div class="gallery-grid">
                        <div class="gallery-item"><img src="/public/Bolo Decorado.png" alt="Doce"></div>
                        <div class="gallery-item"><img src="/public/Coxinha.png" alt="Salgado"></div>
                        <div class="gallery-item"><img src="/public/Brigadeiro.png" alt="Doce"></div>
                        <div class="gallery-item"><img src="/public/Pão de Queijo.png" alt="Pão"></div>
                        <div class="gallery-item"><img src="/public/Chocolate Quente.png" alt="Bebida"></div>
                        <div class="gallery-item"><img src="/public/Fatia Cuca Recheada.png" alt="Cuca"></div>
                    </div>
                </div>
            </section>

            <!-- CONTATO -->
            <section id="contact" class="section">
                <div class="container reveal">
                    <h2 class="section-title">Visite-nos</h2>
                    <div class="about-grid">
                        <div style="background: #eee; height: 400px; border-radius: var(--radius); display: flex; align-items: center; justify-content: center; font-style: italic; color: #888;">
                            [ Mapa de Localização Interativo ]
                        </div>
                        <div style="padding-left: 30px;">
                            <h3 style="margin-bottom: 20px; font-size: 2rem;">Entre em Contato</h3>
                            <p style="margin-bottom: 10px;">📍 Av. das Doçuras, 123 - Centro, Canela - RS</p>
                            <p style="margin-bottom: 10px;">📞 (54) 99999-8888</p>
                            <p style="margin-bottom: 30px;">✉️ contato@doceencanto.com.br</p>
                            
                            <h3 style="margin-bottom: 20px;">Horário de Funcionamento</h3>
                            <p>Segunda a Sábado: 08h às 20h</p>
                            <p>Domingos e Feriados: 09h às 18h</p>
                        </div>
                    </div>
                </div>
            </section>
        </div>

        <!-- ADMIN -->
        <section id="admin" class="section">
            
            <div id="loginSection" class="admin-login">
                <h2 style="margin-bottom: 20px;">Área Restrita</h2>
                <input type="password" id="adminPassword" placeholder="Senha de administrador" onkeypress="if(event.key === 'Enter') login()">
                <button class="btn" style="width: 100%" onclick="login()">Entrar</button>
            </div>

            <div id="adminDashboard" class="admin-dashboard">
                <div class="admin-header">
                    <h2>Gestão Profissional</h2>
                    <button class="btn" onclick="openModal()">+ Novo Produto</button>
                </div>

                <div class="admin-chart-card">
                    <h3 style="margin-bottom: 20px; font-size: 1.5rem;">Resumo de Inventário (Estoque)</h3>
                    <div style="height: 300px;">
                        <canvas id="stockChart"></canvas>
                    </div>
                </div>
                
                <div class="table-container">
                    <table>
                        <thead>
                            <tr>
                                <th>Categoria</th>
                                <th>Produto</th>
                                <th>Preço</th>
                                <th>Estoque</th>
                                <th>Ações</th>
                            </tr>
                        </thead>
                        <tbody id="adminTableBody">
                            <!-- Linhas via JS -->
                        </tbody>
                    </table>
                </div>

                <!-- ASSISTENTE IA -->
                <div class="admin-ai-section" style="background: linear-gradient(135deg, var(--bg-color), #f9f2f3); padding: 30px; border-radius: var(--radius); margin-top: 40px; border: 1px solid var(--border); box-shadow: var(--shadow);">
                    <h3 style="margin-bottom: 20px; font-size: 1.5rem; color: var(--primary-hover); display: flex; align-items: center; gap: 10px;">
                        <span>✨</span> Assistente de Marketing com IA
                    </h3>
                    <div style="display: flex; gap: 15px; margin-bottom: 20px; flex-wrap: wrap;">
                        <input type="text" id="aiToneInput" placeholder="Tom de voz (ex: Luxuoso, Divertido, Urgente)" style="flex: 1; min-width: 250px; padding: 12px 20px; border: 1px solid var(--border); border-radius: 30px; font-family: inherit;">
                        <button class="btn" id="aiGenerateBtn" onclick="generateMarketingStrategy()" style="background: linear-gradient(45deg, var(--primary), var(--primary-hover)); display: flex; align-items: center; gap: 8px;">
                            <span>💡</span> Gerar Estratégia
                        </button>
                    </div>
                    <div id="aiResultArea" style="display: none; background: white; padding: 25px; border-radius: 15px; border: 1px dashed var(--primary); color: #444; line-height: 1.8; font-size: 0.95rem; max-height: 400px; overflow-y: auto;">
                    </div>
                </div>
            </div>
        </section>
    </main>

    <!-- FOOTER -->
    <footer>
        <div class="container">
            <div class="footer-grid">
                <div>
                    <h4 style="font-size: 2rem; margin-bottom: 15px;">Doce Encanto</h4>
                    <p>Celebrando a arte da confeitaria artesanal desde 1995. Cada produto é uma história de amor e dedicação.</p>
                </div>
                <div>
                    <h4>Links Úteis</h4>
                    <ul>
                        <li><a href="javascript:scrollToSection('home')">Início</a></li>
                        <li><a href="javascript:scrollToSection('catalog')">Cardápio</a></li>
                        <li><a href="javascript:scrollToSection('about')">Nossa História</a></li>
                        <li><a href="javascript:scrollToSection('contact')">Contato</a></li>
                    </ul>
                </div>
                <div>
                    <h4>Redes Sociais</h4>
                    <ul>
                        <li><a href="#">Instagram</a></li>
                        <li><a href="#">Facebook</a></li>
                        <li><a href="#">WhatsApp</a></li>
                    </ul>
                </div>
            </div>
            <div style="text-align: center; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 30px; font-size: 0.8rem; opacity: 0.5;">
                &copy; 2026 Padaria Doce Encanto - Todos os direitos reservados.
            </div>
        </div>
    </footer>

    <!-- MODAL CRIAR/EDITAR -->
    <div class="modal-overlay" id="productModal">
        <div class="modal-content">
            <div class="modal-header">
                <h2 id="modalTitle">Novo Produto</h2>
                <button class="close-modal" onclick="closeModal()">×</button>
            </div>
            <form id="productForm" onsubmit="saveProduct(event)">
                <input type="hidden" id="productId">
                <input type="text" id="productName" placeholder="Nome do produto" required>
                <textarea id="productDesc" placeholder="Descrição curta" rows="2"></textarea>
                
                <select id="productCategory" required style="width: 100%; padding: 12px 15px; margin-bottom: 15px; border: 1px solid var(--border); border-radius: 8px; font-family: inherit; font-size: 1rem; outline: none;">
                    <option value="">Selecione uma Categoria...</option>
                    <option value="Cafés e Sucos">Cafés e Sucos</option>
                    <option value="Doces">Doces</option>
                    <option value="Bolos">Bolos</option>
                    <option value="Salgados">Salgados</option>
                    <option value="Outros">Outros</option>
                </select>

                <div style="display: flex; gap: 15px;">
                    <input type="number" id="productPrice" placeholder="Preço (R$)" step="0.01" required>
                    <input type="number" id="productStock" placeholder="Estoque inicial" required>
                </div>
                
                <div style="margin-bottom: 15px; text-align: left;">
                    <label style="font-size: 0.9rem; color: #666; font-weight: 600; display: block; margin-bottom: 5px;">Imagem do Produto</label>
                    <div style="display: flex; gap: 10px; flex-direction: column;">
                        <input type="file" id="productImageFile" accept="image/*" style="margin-bottom: 0;" onchange="handleImageUpload(event)">
                        <div style="text-align: center; color: #888; font-size: 0.85rem;">OU</div>
                        <input type="url" id="productImage" placeholder="URL da Web (Link)" style="margin-bottom: 0;" oninput="updateImagePreview(this.value)">
                    </div>
                    <img id="imagePreview" src="" alt="Preview" style="max-height: 120px; border-radius: 8px; margin-top: 10px; display: none; object-fit: cover;">
                </div>

                <button type="submit" class="btn" style="width: 100%; margin-top: 10px;">Salvar Produto</button>
            </form>
        </div>
    </div>
    
    <div class="toast-container" id="toastContainer"></div>

    <!-- MODAL AUTH -->
    <div class="modal-overlay" id="authModal">
        <div class="modal-content" style="max-width: 380px;">
            <div class="modal-header">
                <h2 id="authTitle" style="color: var(--primary-hover);">Acessar Conta</h2>
                <button class="close-modal" onclick="closeAuthModal()">×</button>
            </div>
            <div id="authForms">
                <input type="email" id="authEmail" placeholder="Seu e-mail" required>
                <input type="password" id="authPassword" placeholder="Sua senha" required>
                <button id="authSubmitBtn" class="btn" onclick="handleAuthSubmit()" style="width: 100%; background: var(--primary-hover); border-radius: 30px; padding: 15px;">Entrar</button>
                <p style="margin-top: 15px; font-size: 0.9rem; text-align: center;">
                    <span id="authSwitchText">Não tem conta?</span> 
                    <a href="#" id="authSwitchLink" onclick="toggleAuthMode()" style="color: var(--primary-hover); font-weight: 700;">Criar agora</a>
                </p>
            </div>
        </div>
    </div>

    <!-- CART DRAWER -->
    <div id="cartDrawer" style="position: fixed; top: 0; right: -400px; width: 380px; height: 100%; background: white; box-shadow: -10px 0 40px rgba(0,0,0,0.1); z-index: 1500; transition: right 0.3s cubic-bezier(0.4, 0, 0.2, 1); display: flex; flex-direction: column;">
        <div style="padding: 25px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; background: var(--bg-color);">
            <h2 style="font-family: 'Cormorant Garamond'; color: var(--primary-hover); margin: 0;">Meu Carrinho 🌸</h2>
            <button onclick="toggleCart()" style="background: none; border: none; font-size: 2rem; cursor: pointer; color: var(--primary-hover);">&times;</button>
        </div>
        <div id="cartItemsList" style="flex-grow: 1; overflow-y: auto; padding: 20px;">
            <!-- Itens via JS -->
        </div>
        <div id="cartFooter" style="padding: 25px; border-top: 1px solid var(--border); background: #fff;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 20px; font-size: 1.2rem; font-weight: 700; color: var(--text-color);">
                <span>Total Estimado:</span>
                <span id="cartTotal">R$ 0,00</span>
            </div>
            <button id="checkoutBtn" class="btn" style="width: 100%; background: var(--primary-hover); border-radius: 30px; padding: 15px; font-size: 1.1rem; display: flex; align-items: center; justify-content: center;" onclick="checkout()">Finalizar Compra</button>
        </div>
    </div>

    <!-- MODAL CONFIRMAÇÃO EXCLUIR -->
    <div class="modal-overlay" id="confirmDeleteModal" style="backdrop-filter: blur(8px); background: rgba(59, 34, 38, 0.4);">
        <div class="modal-content" style="max-width: 400px; text-align: center; border-radius: 20px; padding: 40px;">
            <div style="font-size: 3.5rem; margin-bottom: 20px;">⚠️</div>
            <h2 style="color: var(--text-color); margin-bottom: 15px; font-family: 'Playfair Display';">Tem certeza?</h2>
            <p style="color: #666; margin-bottom: 30px; line-height: 1.6;">Esta ação é permanente e removerá o produto <strong>permanentemente</strong> do seu catálogo digital.</p>
            <div style="display: flex; gap: 15px; justify-content: center;">
                <button class="btn" style="background: #eee; color: #333; flex: 1; border-radius: 30px;" onclick="closeDeleteModal()">Cancelar</button>
                <button class="btn" style="background: var(--danger); color: white; flex: 1; border-radius: 30px;" id="confirmDeleteBtn">Excluir agora</button>
            </div>
        </div>
    </div>

    <!-- MODAL CHECKOUT COMPLETO (FINAL) -->
    <div class="modal-overlay" id="checkoutModal">
        <div class="modal-content" style="max-width: 900px; width: 95%; border-radius: 25px; padding: 40px;">
            <div class="modal-header" style="margin-bottom: 30px;">
                <h2 style="font-family: 'Playfair Display'; font-size: 2.2rem; color: var(--primary-hover);">Finalizar seu Pedido &#127800;</h2>
                <button class="close-modal" onclick="closeCheckout()">&#215;</button>
            </div>
            
            <div class="checkout-grid">
                <!-- COLUNA DADOS -->
             <div id="checkoutForm">
                    <div class="checkout-section-title">&#128205; Endereço de Entrega</div>
                    <div style="display: grid; grid-template-columns: 2fr 1fr; gap: 15px;">
                        <input type="text" id="chkStreet" class="checkout-input" placeholder="Rua / Avenida">
                        <input type="text" id="chkNumber" class="checkout-input" placeholder="N&#186;">
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px;">
                        <input type="text" id="chkComplement" class="checkout-input" placeholder="Complemento (Apto, etc)">
                        <input type="text" id="chkBairro" class="checkout-input" placeholder="Bairro">
                    </div>

                    <div class="checkout-section-title">&#128179; Forma de Pagamento</div>
                    <div class="payment-methods">
                        <div class="payment-option active" id="payPix" onclick="switchPayment('pix')">
                            <span style="font-size: 1.5rem;">&#128241;</span> Pix
                        </div>
                        <div class="payment-option" id="payCard" onclick="switchPayment('card')">
                            <span style="font-size: 1.5rem;">&#128179;</span> Cart&#227;o
                        </div>
                    </div>

                    <!-- AREA PIX -->
                    <div id="pixArea" style="background: #fbfbfc; border: 2px dashed var(--border); border-radius: 15px; padding: 25px; text-align: center;">
                        <div style="color: #00bfa5; font-weight: 700; margin-bottom: 15px; display: flex; align-items: center; justify-content: center; gap: 8px;">
                             <span>⚡ Pagamento Instantâneo</span>
                        </div>
                        <img src="https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=DoceEncanto" style="width: 160px; height: 160px; border-radius: 10px; margin-bottom: 15px; box-shadow: 0 4px 10px rgba(0,0,0,0.1);">
                        <div style="font-size: 0.85rem; color: #666; background: #eee; padding: 10px; border-radius: 8px; cursor: pointer;" onclick="showToast('Chave Pix copiada!')">
                            Chave CNPJ: <strong>00.000.000/0001-00</strong> 📋
                        </div>
                    </div>

                    <!-- AREA CARTÃO -->
                    <div id="cardArea" style="display: none;">
                        <input type="text" class="checkout-input" placeholder="0000 0000 0000 0000">
                        <input type="text" class="checkout-input" placeholder="Nome impresso no Cartão">
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px;">
                            <input type="text" class="checkout-input" placeholder="Validade (MM/AA)">
                            <input type="text" class="checkout-input" placeholder="CVV">
                        </div>
                    </div>
                </div>

                <!-- COLUNA RESUMO -->
                <div style="background: #fff; border: 1px solid var(--border); border-radius: 20px; padding: 25px; align-self: start; box-shadow: var(--shadow);">
                    <h3 style="font-size: 1.2rem; margin-bottom: 20px;">Resumo</h3>
                    <div id="checkoutItemsList" style="max-height: 250px; overflow-y: auto; margin-bottom: 20px;">
                        <!-- Items via JS -->
                    </div>
                    <div style="border-top: 2px solid var(--bg-color); padding-top: 20px;">
                        <div style="display: flex; justify-content: space-between; margin-bottom: 10px; opacity: 0.7;">
                            <span>Subtotal</span>
                            <span id="checkoutSubtotal">R$ 0,00</span>
                        </div>
                        <div style="display: flex; justify-content: space-between; margin-bottom: 25px; font-weight: 700; font-size: 1.4rem; color: var(--text-color);">
                            <span>Total</span>
                            <span id="checkoutTotal">R$ 0,00</span>
                        </div>
                        <button class="btn" style="width: 100%; padding: 18px; border-radius: 30px; font-size: 1.1rem;" onclick="confirmOrder()">Confirmar Pedido</button>
                    </div>
                </div>
            </div>
        </div>
    </div>

    <script>
        // --- 1. INICIALIZAÇÃO DO BANCO DE DADOS ---
        let client = null;
        try {
            const sbUrl = '__SB_URL__';
            const sbKey = '__SB_KEY__';
            
            if (sbUrl && sbKey && !sbUrl.includes('__')) {
                client = supabase.createClient(sbUrl, sbKey);
                console.log('Supabase carregado com sucesso.');
            }
        } catch (e) {
            console.error('Falha crítica na conexão com Supabase:', e);
        }

        let adminToken = '';
        let productsCache = [];
        let currentActiveCategory = null;
        let currentUser = null;
        let cart = [];
        let isSignUpMode = false;

        window.showToast = function(msg, type = 'success') {
            const container = document.getElementById('toastContainer');
            if(!container) return;
            const t = document.createElement('div');
            t.className = 'toast ' + type;
            t.innerHTML = msg;
            container.appendChild(t);
            setTimeout(() => t.remove(), 3000);
        };

        const categoryEmojis = {
            'Cafés e Sucos': '☕',
            'Doces': '🍬',
            'Bolos': '🍰',
            'Salgados': '🥪',
            'Outros': '🥖'
        };

        // --- 2. INICIALIZAÇÃO ---
        document.addEventListener('DOMContentLoaded', async () => {
            if (client) await checkUser();
            await loadProducts();
            
            if (localStorage.getItem('darkMode') === 'true') {
                document.body.classList.add('dark-mode');
                const btn = document.querySelector('.dark-mode-toggle');
                if (btn) btn.innerHTML = '☀️';
            }
        });

        // --- 3. NAVEGAÇÃO ---
        function scrollToSection(id) {
            var pub = document.getElementById('publicContent');
            var adm = document.getElementById('admin');
            if(pub) pub.style.display = 'block';
            if(adm) adm.style.display = 'none';
            var el = document.getElementById(id);
            if(el) {
                var y = el.getBoundingClientRect().top + window.scrollY - 100;
                window.scrollTo({ top: y, behavior: 'smooth' });
            }
        }

        function switchTab(tabId) {
            if (tabId === 'admin') {
                document.getElementById('publicContent').style.display = 'none';
                document.getElementById('admin').style.display = 'block';
                window.scrollTo(0, 0);
            } else {
                scrollToSection(tabId);
            }
        }

        function toggleDarkMode() {
            const isDark = document.body.classList.toggle('dark-mode');
            localStorage.setItem('darkMode', isDark);
            const btn = document.querySelector('.dark-mode-toggle');
            if (btn) btn.innerHTML = isDark ? '☀️' : '🌙';
            
            if (adminToken && productsCache.length > 0) {
                renderAdminChart(productsCache);
            }
        }

        function showToast(msg, type = 'success') {
            const t = document.createElement('div');
            t.className = 'toast ' + type;
            t.innerHTML = msg;
            document.getElementById('toastContainer').appendChild(t);
            setTimeout(() => t.remove(), 3000);
        }

        function initReveals() {
            const reveals = document.querySelectorAll('.reveal');
            const observer = new IntersectionObserver((entries) => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) entry.target.classList.add('active');
                });
            }, { threshold: 0.1 });
            reveals.forEach(r => observer.observe(r));
        }

        function renderFeaturedCarousel(products) {
            const container = document.getElementById('featuredCarousel');
            if (!container) return;
            
            const featured = products.filter(p => Number(p.stock) > 0).slice(0, 5);
            if (featured.length === 0) {
                container.innerHTML = '<div style="opacity:0.5; padding: 40px;">Confira nossas delícias logo abaixo!</div>';
                return;
            }

            container.innerHTML = featured.map((p, idx) => {
                const img = p.image_url || 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=600&q=80';
                return '<div class="product-card" style="position: absolute; width: 300px;">' +
                    '<img src="' + img + '" class="product-img">' +
                    '<div class="product-info">' +
                        '<h3 class="product-title">' + p.name + '</h3>' +
                        '<p class="product-price">R$ ' + Number(p.price).toFixed(2).replace('.', ',') + '</p>' +
                        '<button class="btn-buy" onclick="addToCart(\\\'' + p.id + '\\\')">Selecionar</button>' +
                    '</div>' +
                '</div>';
            }).join('');

            if (featured.length > 2) {
                let fIndex = 0;
                const cards = Array.from(container.querySelectorAll('.product-card'));
                const update = () => {
                    cards.forEach((card, i) => {
                        let diff = i - fIndex;
                        if (diff > Math.floor(cards.length/2)) diff -= cards.length;
                        if (diff < -Math.floor(cards.length/2)) diff += cards.length;
                        
                        if (diff === 0) {
                            card.style.transform = 'translateZ(150px)';
                            card.style.opacity = '1'; card.style.zIndex = '10'; card.style.filter = 'brightness(1)';
                        } else {
                            const offset = diff * 200;
                            card.style.transform = 'translateX(' + offset + 'px) translateZ(-50px) rotateY(' + (-diff * 25) + 'deg)';
                            card.style.opacity = '0.7'; card.style.zIndex = '5'; card.style.filter = 'brightness(0.6)';
                        }
                    });
                };
                update();
                setInterval(() => { fIndex = (fIndex + 1) % cards.length; update(); }, 4500);
            }
        }

        async function api(endpoint, method = 'GET', body = null) {
            const headers = { 'Content-Type': 'application/json' };
            if (adminToken) headers['x-admin-password'] = adminToken;
            const options = { method, headers };
            if (body) options.body = JSON.stringify(body);
            
            const res = await fetch('/api' + endpoint, options);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Erro desconhecido');
            return data;
        }

        // --- 4. AUTH LOGIC ---
        async function checkUser() {
            const { data: { session } } = await client.auth.getSession();
            currentUser = session ? session.user : null;
            updateAuthUI();
            if (currentUser) {
                await fetchCart();
            } else {
                loadLocalCart();
            }
        }

        function updateAuthUI() {
            const container = document.getElementById('userAuthSection');
            if (currentUser) {
                const userEmail = currentUser.email.split('@')[0];
                container.innerHTML = '<div style="display: flex; align-items: center; gap: 10px;">' +
                        '<span style="font-size: 0.8rem; color: var(--primary-hover);">Olá, ' + userEmail + '</span>' +
                        '<button onclick="logout()" style="font-size: 0.7rem; padding: 4px 8px; border: 1px solid #ccc;">Sair</button>' +
                    '</div>';
            } else {
                container.innerHTML = '<button onclick="openAuthModal()" style="border: 1px solid var(--primary); color: var(--primary);">Login</button>';
            }
        }

        function openAuthModal() { document.getElementById('authModal').classList.add('active'); }
        function closeAuthModal() { document.getElementById('authModal').classList.remove('active'); }

        function toggleAuthMode() {
            isSignUpMode = !isSignUpMode;
            document.getElementById('authTitle').innerText = isSignUpMode ? 'Criar Conta 🌸' : 'Acessar Conta';
            document.getElementById('authSubmitBtn').innerText = isSignUpMode ? 'Cadastrar' : 'Entrar';
            document.getElementById('authSwitchText').innerText = isSignUpMode ? 'Já tem conta?' : 'Não tem conta?';
            document.getElementById('authSwitchLink').innerText = isSignUpMode ? 'Fazer Login' : 'Criar agora';
        }

        async function handleAuthSubmit() {
            const email = document.getElementById('authEmail').value;
            const password = document.getElementById('authPassword').value;
            if (!email || !password) return showToast('Preencha os campos!', 'error');

            try {
                if (isSignUpMode) {
                    const { error } = await client.auth.signUp({ email, password });
                    if (error) throw error;
                    showToast('Conta criada! Verifique seu e-mail.');
                } else {
                    const { error } = await client.auth.signInWithPassword({ email, password });
                    if (error) throw error;
                    showToast('Login realizado!');
                }
                closeAuthModal();
                await checkUser();
            } catch (err) {
                showToast(err.message, 'error');
            }
        }

        async function logout() {
            await client.auth.signOut();
            currentUser = null;
            cart = [];
            updateAuthUI();
            renderCart();
            showToast('Tchau! Até logo.');
        }

        // --- 5. CART & CHECKOUT ---
        function toggleCart() {
            const d = document.getElementById('cartDrawer');
            d.style.right = d.style.right === '0px' ? '-400px' : '0px';
        }

        function loadLocalCart() {
            const saved = localStorage.getItem('cart');
            cart = saved ? JSON.parse(saved) : [];
            renderCart();
        }

        async function fetchCart() {
            if (!currentUser) return;
            try {
                const { data, error } = await client.from('cart_items').select('product_id, quantity, products(name, price, image_url)').eq('user_id', currentUser.id);
                if (error) throw error;
                cart = data.map(item => ({
                    id: item.product_id, name: item.products.name, price: item.products.price, image_url: item.products.image_url, quantity: item.quantity
                }));
                renderCart();
            } catch (err) { console.error('Erro cart:', err); }
        }

        async function addToCart(productId) {
            const p = productsCache.find(x => x.id === productId);
            if (!p) return;
            const existing = cart.find(item => item.id === productId);
            if (existing) existing.quantity++;
            else cart.push({ ...p, quantity: 1 });

            if (currentUser) {
                await client.from('cart_items').upsert([{ user_id: currentUser.id, product_id: productId, quantity: existing ? existing.quantity : 1 }], { onConflict: 'user_id,product_id' });
            } else {
                localStorage.setItem('cart', JSON.stringify(cart));
            }
            renderCart();
            showToast('Adicionado ao carrinho! 🌸');
            if (document.getElementById('cartDrawer').style.right !== '0px') toggleCart();
        }

        function renderCart() {
            const list = document.getElementById('cartItemsList');
            const count = document.getElementById('cartCount');
            const totalEl = document.getElementById('cartTotal');
            if (cart.length === 0) {
                list.innerHTML = '<div style="text-align:center; color:#888; margin-top:50px;">Seu carrinho está vazio 🌸</div>';
                count.style.display = 'none';
                totalEl.innerText = 'R$ 0,00';
                return;
            }
            count.innerText = cart.reduce((acc, item) => acc + item.quantity, 0);
            count.style.display = 'block';
            let total = 0;
            list.innerHTML = cart.map(item => {
                total += item.price * item.quantity;
                const img = item.image_url || 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=200&q=80';
                const priceFormatted = Number(item.price).toFixed(2).replace('.', ',');
                
                return '<div style="display: flex; gap: 15px; margin-bottom: 20px; align-items: center; background: var(--bg-color); padding: 10px; border-radius: 15px;">' +
                        '<img src="' + img + '" style="width: 60px; height: 60px; object-fit: cover; border-radius: 10px;">' +
                        '<div style="flex-grow: 1;">' +
                            '<div style="font-weight: 700; font-size: 0.9rem;">' + item.name + '</div>' +
                            '<div style="color: var(--primary-hover); font-weight: 600;">R$ ' + priceFormatted + '</div>' +
                            '<div style="display: flex; align-items: center; gap: 10px; margin-top: 5px;">' +
                                '<button onclick="updateQty(\\\'' + item.id + '\\\', -1)" style="width: 24px; height: 24px; border-radius: 50%; border: 1px solid var(--primary); background: white;">-</button>' +
                                '<span>' + item.quantity + '</span>' +
                                '<button onclick="updateQty(\\\'' + item.id + '\\\', 1)" style="width: 24px; height: 24px; border-radius: 50%; border: 1px solid var(--primary); background: white;">+</button>' +
                            '</div>' +
                        '</div>' +
                        '<button onclick="removeFromCart(\\\'' + item.id + '\\\')" style="color: var(--danger); background: none; border: none; font-size: 1.2rem; cursor: pointer;">&times;</button>' +
                    '</div>';
            }).join('');
            totalEl.innerText = 'R$ ' + total.toFixed(2).replace('.', ',');
        }

        async function updateQty(id, delta) {
            const item = cart.find(x => x.id === id);
            if (!item) return;
            item.quantity += delta;
            if (item.quantity <= 0) return removeFromCart(id);
            if (currentUser) await client.from('cart_items').upsert([{ user_id: currentUser.id, product_id: id, quantity: item.quantity }]);
            else localStorage.setItem('cart', JSON.stringify(cart));
            renderCart();
        }

        async function removeFromCart(id) {
            cart = cart.filter(x => x.id !== id);
            if (currentUser) await client.from('cart_items').delete().eq('user_id', currentUser.id).eq('product_id', id);
            else localStorage.setItem('cart', JSON.stringify(cart));
            renderCart();
        }

        function checkout() {
            if (!currentUser) { showToast('Faça login para finalizar!', 'error'); openAuthModal(); return; }
            if (cart.length === 0) return showToast('Carrinho vazio!', 'error');
            const summary = document.getElementById('checkoutItemsList');
            const totalEl = document.getElementById('checkoutTotal');
            const subtotalEl = document.getElementById('checkoutSubtotal');
            let total = 0;
            summary.innerHTML = cart.map(item => {
                total += item.price * item.quantity;
                const sub = (item.price * item.quantity).toFixed(2).replace('.', ',');
                return '<div style="display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 0.9rem;">' +
                        '<span>' + item.quantity + 'x ' + item.name + '</span>' +
                        '<span>R$ ' + sub + '</span>' +
                    '</div>';
            }).join('');
            const totalFormatted = 'R$ ' + total.toFixed(2).replace('.', ',');
            if (totalEl) totalEl.innerText = totalFormatted;
            if (subtotalEl) subtotalEl.innerText = totalFormatted;
            document.getElementById('checkoutModal').classList.add('active');
        }

        function closeCheckout() { document.getElementById('checkoutModal').classList.remove('active'); }

        function switchPayment(method) {
            const isPix = method === 'pix';
            document.getElementById('pixArea').style.display = isPix ? 'block' : 'none';
            document.getElementById('cardArea').style.display = isPix ? 'none' : 'block';
            document.getElementById('payPix').classList.toggle('active', isPix);
            document.getElementById('payCard').classList.toggle('active', !isPix);
        }

        async function confirmOrder() {
            if (!document.getElementById('chkStreet').value || !document.getElementById('chkNumber').value) {
                return showToast('Preencha o endereço completo!', 'error');
            }
            try {
                const btn = document.querySelector('#checkoutModal .btn');
                btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Processando...';
                if (currentUser) await client.from('cart_items').delete().eq('user_id', currentUser.id);
                showToast('Pedido confirmado! ✨');
                cart = []; renderCart(); closeCheckout();
                if (document.getElementById('cartDrawer').style.right === '0px') toggleCart();
            } catch (err) { showToast('Erro: ' + err.message, 'error'); }
            finally { 
                const btn = document.querySelector('#checkoutModal .btn');
                btn.disabled = false; btn.innerText = 'Confirmar Pedido'; 
            }
        }

        // --- 6. UI INTERACTIONS ---
        async function loadProducts() {
            try {
                const products = await api('/products');
                productsCache = products;
                renderCategoriesCards();
                renderFeaturedCarousel(products);
                if (adminToken) { renderAdminTable(products); renderAdminChart(products); }
                setTimeout(initReveals, 500);
            } catch (err) { console.error('Erro loadProducts:', err); }
        }

        function renderCategoriesCards() {
            const grid = document.getElementById('publicCategoriesGrid');
            const categories = Object.keys(categoryEmojis);
            const activeAll = !currentActiveCategory ? 'active' : '';
            
            let html = '<div class="category-chip ' + activeAll + '" onclick="openCategory(null)">Todos</div>';
            html += categories.map(cat => {
                const active = currentActiveCategory === cat ? 'active' : '';
                return '<div class="category-chip ' + active + '" onclick="openCategory(\\'' + cat + '\\')">' + cat + '</div>';
            }).join('');
            grid.innerHTML = html;
            filterProducts();
        }

        function openCategory(category) {
            currentActiveCategory = category;
            const emoji = category ? categoryEmojis[category] + ' ' : '';
            document.getElementById('currentCategoryTitle').innerText = category ? emoji + category : 'Todos os Produtos';
            document.getElementById('searchInput').value = '';
            renderCategoriesCards();
        }

        function filterProducts() {
            const term = document.getElementById('searchInput').value.toLowerCase();
            const filtered = productsCache.filter(p => {
                const matchCat = currentActiveCategory ? (p.category || 'Outros') === currentActiveCategory : true;
                const matchSearch = p.name.toLowerCase().includes(term) || (p.description && p.description.toLowerCase().includes(term));
                return matchCat && matchSearch;
            });
            renderCatalog(filtered, term !== '');
        }

        let carouselInterval, carouselIndex = 0, carouselCards = [];

        function renderCatalog(products, isFiltering = false) {
            const container = document.getElementById('publicProductGrid');
            if (carouselInterval) clearInterval(carouselInterval);
            
            if (products.length === 0) {
                container.className = 'product-grid';
                const msg = isFiltering ? 'Nenhum produto encontrado.' : 'Esta categoria ainda não possui produtos.';
                container.innerHTML = '<div style="text-align: center; padding: 60px; grid-column: 1/-1;">' + msg + '</div>';
                return;
            }
            
            container.className = (products.length > 2 && !isFiltering) ? 'carousel-stage' : 'product-grid';
            container.innerHTML = products.map((p, idx) => {
                const stock = Number(p.stock) || 0;
                const config = stock <= 0 ? ['out', 'Esgotado'] : stock <= 5 ? ['low', 'Últimas Unidades'] : ['available', 'Disponível'];
                const img = p.image_url || 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=600&q=80';
                const priceFormat = Number(p.price).toFixed(2).replace('.', ',');
                const stockText = stock <= 0 ? 'Sem estoque' : stock + ' un.';
                const btnText = stock <= 0 ? 'Indisponível' : 'Adicionar';
                const disabled = stock <= 0 ? 'disabled' : '';

                return '<div class="product-card reveal" data-idx="' + idx + '" style="position: relative;">' +
                    '<div class="status-badge ' + config[0] + '">' + config[1] + '</div>' +
                    '<img src="' + img + '" class="product-img" onerror="this.src=\\'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=600&q=80\\';">' +
                    '<div class="product-info">' +
                        '<h3 class="product-title">' + p.name + '</h3>' +
                        '<p class="product-desc">' + (p.description || '') + '</p>' +
                        '<div class="product-meta">' +
                            '<span class="product-price">R$ ' + priceFormat + '</span>' +
                            '<span class="product-stock ' + (stock <= 0 ? 'out' : '') + '">' + stockText + '</span>' +
                        '</div>' +
                        '<button class="btn-buy" onclick="addToCart(\\'' + p.id + '\\'); event.stopPropagation();" ' + disabled + '>' +
                            btnText +
                        '</button>' +
                    '</div>' +
                '</div>';
            }).join('');
            
            if (container.className === 'carousel-stage') initCarousel3D(container); else initReveals();
        }

        function initCarousel3D(container) {
            carouselCards = Array.from(container.querySelectorAll('.product-card'));
            carouselIndex = 0; 
            updateCarousel3D();
            carouselInterval = setInterval(() => { 
                carouselIndex = (carouselIndex + 1) % carouselCards.length; 
                updateCarousel3D(); 
            }, 3500);
            carouselCards.forEach((card, idx) => { 
                card.onclick = () => { carouselIndex = idx; updateCarousel3D(); }; 
            });
        }

        function updateCarousel3D() {
            const isMobile = window.innerWidth < 768;
            carouselCards.forEach((card, i) => {
                let diff = i - carouselIndex;
                if (diff > Math.floor(carouselCards.length/2)) diff -= carouselCards.length;
                if (diff < -Math.floor(carouselCards.length/2)) diff += carouselCards.length;
                
                if (diff === 0) {
                    card.style.transform = 'translate(0,0) translateZ(100px) rotateY(0)';
                    card.style.opacity = '1'; card.style.zIndex = '10'; card.style.filter = 'brightness(1)';
                } else if (Math.abs(diff) === 1) {
                    const offset = isMobile ? 120 : 250;
                    const rotate = -Math.sign(diff) * 35;
                    card.style.transform = 'translate(' + (Math.sign(diff) * offset) + 'px, 0) translateZ(-50px) rotateY(' + rotate + 'deg)';
                    card.style.opacity = '0.7'; card.style.zIndex = '5'; card.style.filter = 'brightness(0.7)';
                } else {
                    card.style.transform = 'translate(0,0) translateZ(-300px)';
                    card.style.opacity = '0'; card.style.zIndex = '1';
                }
            });
        }

        // --- 7. ADMIN LOGIC ---
        let stockChartInstance = null;
        function renderAdminChart(products) {
            const ctx = document.getElementById('stockChart').getContext('2d');
            if (stockChartInstance) stockChartInstance.destroy();
            const top8 = [...products].sort((a,b) => b.stock - a.stock).slice(0,8);
            stockChartInstance = new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: top8.map(p => p.name),
                    datasets: [{ label: 'Estoque', data: top8.map(p => p.stock), backgroundColor: 'rgba(197, 139, 152, 0.6)', borderRadius: 10 }]
                },
                options: { responsive: true, maintainAspectRatio: false }
            });
        }

        function updateImagePreview(url) {
            const preview = document.getElementById('imagePreview');
            if (url) { preview.src = url; preview.style.display = 'block'; }
            else preview.style.display = 'none';
        }

        function login() {
            const pwd = document.getElementById('adminPassword').value;
            if(!pwd) return;
            adminToken = pwd;
            document.getElementById('loginSection').style.display = 'none';
            document.getElementById('adminDashboard').style.display = 'block';
            renderAdminTable(productsCache);
            showToast('Acesso administrativo ativado.');
        }

        function renderAdminTable(products) {
            document.getElementById('adminTableBody').innerHTML = products.map(p => {
                const price = Number(p.price).toFixed(2).replace('.', ',');
                return '<tr>' +
                    '<td><span style="background:var(--bg-color); padding: 4px 8px; border-radius:4px;">' + (p.category||'Outros') + '</span></td>' +
                    '<td><strong>' + p.name + '</strong></td>' +
                    '<td>R$ ' + price + '</td>' +
                    '<td>' +
                        '<input type="number" id="stock-input-' + p.id + '" value="' + p.stock + '" style="width: 60px;">' +
                        '<button onclick="quickUpdateStock(\\'' + p.id + '\\')">' + 'OK</button>' +
                    '</td>' +
                    '<td>' +
                        '<button onclick="editProduct(\\'' + p.id + '\\')">' + 'Edit</button>' +
                        '<button onclick="deleteProduct(\\'' + p.id + '\\')">' + 'X</button>' +
                    '</td>' +
                '</tr>';
            }).join('');
        }

        async function quickUpdateStock(id) {
            const val = document.getElementById('stock-input-' + id).value;
            const stock = parseInt(val);
            const prod = productsCache.find(p => p.id === id);
            try { await api('/products/'+id, 'PUT', { ...prod, stock }); showToast('OK!'); loadProducts(); }
            catch (err) { showToast(err.message, 'error'); }
        }

        function handleImageUpload(e) {
            const file = e.target.files[0]; if (!file) return;
            const reader = new FileReader();
            reader.onload = (e) => {
                const preview = document.getElementById('imagePreview');
                preview.src = e.target.result; preview.style.display = 'block';
                document.getElementById('productImage').value = ''; // Limpa URL se subiu arquivo
            };
            reader.readAsDataURL(file);
        }

        function openModal(p = null) {
            document.getElementById('productId').value = p ? p.id : '';
            document.getElementById('productName').value = p ? p.name : '';
            document.getElementById('productDesc').value = p ? p.description : '';
            document.getElementById('productCategory').value = p ? p.category : '';
            document.getElementById('productPrice').value = p ? p.price : '';
            document.getElementById('productStock').value = p ? p.stock : '';
            document.getElementById('productImage').value = p ? p.image_url : '';
            if (p && p.image_url) { const img = document.getElementById('imagePreview'); img.src = p.image_url; img.style.display = 'block'; }
            else document.getElementById('imagePreview').style.display = 'none';
            document.getElementById('productModal').classList.add('active');
        }

        function closeModal() { document.getElementById('productModal').classList.remove('active'); }
        function editProduct(id) { openModal(productsCache.find(p => p.id === id)); }

        async function saveProduct(e) {
            e.preventDefault();
            const preview = document.getElementById('imagePreview');
            const payload = {
                name: document.getElementById('productName').value,
                description: document.getElementById('productDesc').value,
                category: document.getElementById('productCategory').value,
                price: parseFloat(document.getElementById('productPrice').value),
                stock: parseInt(document.getElementById('productStock').value),
                image_url: preview.src.startsWith('data:image') ? preview.src : document.getElementById('productImage').value
            };
            const id = document.getElementById('productId').value;
            try {
                if (id) await api('/products/'+id, 'PUT', payload); else await api('/products', 'POST', payload);
                showToast('Salvo!'); closeModal(); loadProducts();
            } catch (err) { showToast(err.message, 'error'); }
        }

        let productToDeleteId = null;
        function deleteProduct(id) {
            productToDeleteId = id;
            document.getElementById('confirmDeleteModal').classList.add('active');
            document.getElementById('confirmDeleteBtn').onclick = async () => {
                try { 
                    await api('/products/'+productToDeleteId, 'DELETE'); 
                    showToast('Removido'); 
                    loadProducts(); 
                    document.getElementById('confirmDeleteModal').classList.remove('active'); 
                }
                catch (err) { showToast(err.message, 'error'); }
            }
        }
        function closeDeleteModal() { document.getElementById('confirmDeleteModal').classList.remove('active'); }

        async function generateMarketingStrategy() {
            const btn = document.getElementById('aiGenerateBtn');
            const resultArea = document.getElementById('aiResultArea');
            const tone = document.getElementById('aiToneInput').value;
            
            btn.innerHTML = '<span class="spinner" style="display:inline-block; width:15px; height:15px; border:2px solid white; border-top:2px solid transparent; border-radius:50%; animation:spin 1s linear infinite;"></span> Pensando...';
            btn.disabled = true;
            resultArea.style.display = 'block';
            resultArea.innerHTML = '<div style="text-align:center; color:#888; padding:20px;">Acessando mentes criativas da IA... 🌸</div>';
            
            try {
                // a função api já prefixa com /api automaticamente
                const data = await api('/admin/ia-marketing', 'POST', { tone });
                
                let html = data.result
                    .replace(/\\*\\*(.*?)\\*\\*/g, '<strong>$1</strong>')
                    .replace(/\\*(.*?)\\*/g, '<em>$1</em>')
                    .replace(/\\n/g, '<br>');
                    
                resultArea.innerHTML = html;
            } catch (err) {
                resultArea.innerHTML = '<div style="color:var(--danger); padding:10px;">❌ Erro: ' + err.message + '</div>';
            } finally {
                btn.innerHTML = '<span>💡</span> Gerar Estratégia';
                btn.disabled = false;
            }
        }
        
        if(!document.querySelector('style#ai-style')) {
            const style = document.createElement('style');
            style.id = 'ai-style';
            style.innerHTML = '@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }';
            document.head.appendChild(style);
        }
    </script>
</body>
</html>
`;

app.get("/", (req, res) => {
    // Injeção ultra-segura para evitar SyntaxError no navegador
    const safeUrl = (supabaseUrl || '').trim();
    const safeKey = (supabaseKey || '').trim();

    let finalHtml = htmlUI.replace('__SB_URL__', safeUrl).replace('__SB_KEY__', safeKey);
    res.send(finalHtml);
});

// --- INICIALIZAÇÃO ROBUSTA E MONITORADA ---
process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ REJEIÇÃO NÃO TRATADA:', reason);
});

process.on('uncaughtException', (err) => {
    console.error('❌ ERRO NÃO CAPTURADO NO SERVIDOR:', err);
});

try {
    app.listen(PORT, '0.0.0.0', () => {
        console.log(`\n========================================`);
        console.log(`🚀 DOCE ENCANTO: SERVIDOR ATIVO`);
        console.log(`📍 Link: http://localhost:${PORT}`);
        console.log(`🛡️ Monitoramento: Ligado`);
        console.log(`========================================\n`);
    }).on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            console.error(`❌ PORTA ${PORT} EM USO: Feche o terminal antigo e tente novamente.`);
            process.exit(1);
        }
    });
} catch (error) {
    console.error('❌ FALHA AO INICIAR EXPRESS:', error);
}
