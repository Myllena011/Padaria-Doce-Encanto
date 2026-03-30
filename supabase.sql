-- 1. Tabela de Produtos
create table public.products (
  id uuid default gen_random_uuid() primary key,
  name text not null,
  description text,
  category text not null default 'Outros',
  price numeric(10, 2) not null,
  stock integer not null default 0,
  image_url text,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 2. Tabela de Carrinho (Persistente)
create table public.cart_items (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) not null,
  product_id uuid references public.products(id) on delete cascade not null,
  quantity integer not null default 1,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(user_id, product_id)
);

-- Habilitar RLS (Row Level Security)
alter table public.cart_items enable row level security;

-- Polices para o Carrinho (Usuário só vê o seu próprio)
create policy "Users can manage their own cart" 
  on public.cart_items for all 
  using (auth.uid() = user_id);

-- Para a tabela de produtos, permitir leitura pública
alter table public.products enable row level security;
create policy "Products are viewable by everyone" 
  on public.products for select using (true);

